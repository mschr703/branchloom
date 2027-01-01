import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { AgentQuestion, AnswerAgentQuestions, AgentQuestionDelivery } from '../shared/agent-questions';
import { askAboutLimitWait, limitWaits } from './usage-limit-wait';
import { scanModelContext } from './sensitive-content';
import { fitsCard } from './card-work-revision';
import { assertNoWorkflowRound } from './workflow-round-ledger';
import type { StudioStore } from './store';

type Row = {
  id: string; project_id: string; card_id: string; card_title: string; session_id: string;
  agent_name: string; card_revision: number; current_revision: number; work_revision: number; card_changed: number; card_archived_at: string | null; session_state: string;
  question: string; asked_at: string; answer_id: string | null; answer: string | null; answer_source: 'user' | null;
  answered_at: string | null; delivery: AgentQuestionDelivery; delivered_at: string | null;
  delivery_note: string | null; standalone: number | null; delivery_block: AgentQuestion['blocked'] | null; replaced: number; paused: number; ended: number; in_round: number; one_shot: number; taken: number; continued: number;
};

/** SQL for a question `q` and its card `c`: the card still asks for what the agent read. Sorting it changes nothing about that. */
export const questionFitsCard = 'q.card_revision BETWEEN c.work_revision AND c.content_revision';

const RECEIVABLE_SQL = `q.delivery = 'open' AND q.answer_id IS NULL
  AND c.archived_at IS NULL AND ${questionFitsCard} AND s.state = 'running'
  AND s.id = (SELECT latest.id FROM sessions latest WHERE latest.card_id = q.card_id
    ORDER BY latest.started_at DESC, latest.rowid DESC LIMIT 1)`;

const PAUSED_SQL = `q.delivery = 'open' AND q.answer_id IS NULL
  AND c.archived_at IS NULL AND ${questionFitsCard} AND s.state = 'stopped'
  AND EXISTS (SELECT 1 FROM session_waits pause WHERE pause.session_id = s.id AND pause.ended_at IS NULL)
  AND s.id = (SELECT latest.id FROM sessions latest WHERE latest.card_id = q.card_id
    ORDER BY latest.started_at DESC, latest.rowid DESC LIMIT 1)`;

/** A run that works off its task and ends cannot wait for a person. What it asked stays open while its step is not done, and the answer goes into the next run. */
const ENDED_SQL = `q.delivery = 'open' AND q.answer_id IS NULL
  AND c.archived_at IS NULL AND ${questionFitsCard} AND s.state IN ('exited', 'failed')
  AND EXISTS (SELECT 1 FROM workflow_progress step JOIN workflows route ON route.id = step.workflow_id
    WHERE step.session_id = s.id AND step.state = 'needs_review' AND step.step_index = route.current_step AND route.state = 'paused')
  AND s.id = (SELECT latest.id FROM sessions latest WHERE latest.card_id = q.card_id
    ORDER BY latest.started_at DESC, latest.rowid DESC LIMIT 1)`;
/** A count of answers (older packages) cannot prove that a particular full reply was sent. */
export const answerReceived = (time: string) => `EXISTS (
  SELECT 1 FROM sessions later
  JOIN session_start_packages start ON start.session_id = later.id
  JOIN session_run_evidence launch ON launch.session_id = later.id
  WHERE later.card_id = q.card_id AND later.id <> q.session_id AND later.started_at >= ${time}
    AND launch.prompt_delivery IN ('argv','pty-written')
    AND EXISTS (SELECT 1 FROM json_each(start.question_ids_json) item WHERE item.key = q.id AND item.value = q.answer_id))`;
const TAKEN_SQL = `q.delivery = 'prepared' AND s.state <> 'running' AND ${answerReceived('answer.created_at')}`;
const OPEN_SQL = `(${RECEIVABLE_SQL} OR ${PAUSED_SQL} OR ${ENDED_SQL})`;

const BLOCKED_SQL = `q.delivery_block IS NOT NULL AND c.archived_at IS NULL AND s.state <> 'running'
  AND NOT EXISTS (SELECT 1 FROM sessions active WHERE active.card_id = q.card_id AND active.state = 'running')
  AND NOT EXISTS (SELECT 1 FROM decision_replacements r WHERE r.old_id = q.answer_id)
  AND NOT (${TAKEN_SQL})`;
const INBOX_SQL = `FROM agent_questions q
  JOIN cards c ON c.id = q.card_id AND c.project_id = q.project_id
  JOIN sessions s ON s.id = q.session_id AND s.card_id = q.card_id AND s.project_id = q.project_id
  LEFT JOIN agent_question_answers answer ON answer.id = q.answer_id
  WHERE q.project_id = ?`;
const NEEDS_PERSON_SQL = `${INBOX_SQL} AND (${OPEN_SQL} OR (${BLOCKED_SQL}))`;

export function installAgentQuestions(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS agent_question_answers (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    answer TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'user' CHECK(source = 'user'), created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agent_questions (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL, card_revision INTEGER NOT NULL,
    question TEXT NOT NULL, asked_at TEXT NOT NULL,
    answer_id TEXT REFERENCES agent_question_answers(id),
    delivery TEXT NOT NULL DEFAULT 'open' CHECK(delivery IN ('open','prepared','delivered','stale','failed')),
    delivered_at TEXT, delivery_note TEXT,
    UNIQUE(session_id, request_id)
  );
  CREATE INDEX IF NOT EXISTS agent_questions_project_recent ON agent_questions(project_id, asked_at DESC);`);
  const columns = db.pragma('table_info(agent_question_answers)') as { name: string }[];
  if (!columns.some(column => column.name === 'original_id'))
    db.exec('ALTER TABLE agent_question_answers ADD COLUMN original_id TEXT');
  if (!columns.some(column => column.name === 'standalone'))
    db.exec('ALTER TABLE agent_question_answers ADD COLUMN standalone INTEGER NOT NULL DEFAULT 0');
  if (!(db.pragma('table_info(agent_questions)') as { name: string }[]).some(column => column.name === 'delivery_block')) {
    // Older versions remembered only section counts. Where an answer may already have gone along,
    // ask once for confirmation rather than silently sending it again or claiming it arrived.
    db.transaction(() => db.exec(`ALTER TABLE agent_questions ADD COLUMN delivery_block TEXT;
      UPDATE agent_questions AS q SET delivery_block = 'unverified'
      WHERE (q.delivery IN ('stale','failed') AND q.answer_id IS NOT NULL) OR (q.delivery = 'prepared' AND
        (EXISTS (SELECT 1 FROM session_run_evidence original WHERE original.session_id = q.session_id AND original.mode = 'interactive')
        OR EXISTS (
        SELECT 1 FROM agent_question_answers a JOIN sessions later ON later.card_id = q.card_id
        JOIN session_start_packages start ON start.session_id = later.id
        WHERE a.id = q.answer_id AND later.id <> q.session_id AND later.started_at >= a.created_at
          AND start.question_ids_json IS NULL
          AND EXISTS (SELECT 1 FROM json_each(start.parts_json) p WHERE json_extract(p.value, '$.id') = 'answers')
          AND NOT EXISTS (SELECT 1 FROM json_each(start.parts_json) p WHERE json_extract(p.value, '$.id') = 'review')
      )));`)).immediate();
  }
}

function questionRow(store: StudioStore, id: string): Row | undefined {
  return store.db.prepare(`SELECT q.*, c.title AS card_title, c.content_revision AS current_revision, c.work_revision,
    NOT (${questionFitsCard}) AS card_changed, c.archived_at AS card_archived_at,
    s.state AS session_state, a.name AS agent_name,
    answer.answer, answer.standalone, answer.source AS answer_source, answer.created_at AS answered_at,
    EXISTS (SELECT 1 FROM decision_replacements r WHERE r.old_id = q.answer_id) AS replaced,
    ${PAUSED_SQL} AS paused, ${ENDED_SQL} AS ended, ${TAKEN_SQL} AS taken,
    EXISTS (SELECT 1 FROM workflow_progress step JOIN workflow_plan_members member ON member.workflow_id = step.workflow_id WHERE step.session_id = s.id) AS in_round,
    EXISTS (SELECT 1 FROM session_run_evidence launch WHERE launch.session_id = s.id AND launch.mode = 'one-shot' AND launch.agent_kind IN ('codex', 'claude')) AS one_shot,
    q.delivery = 'stale' AND EXISTS (SELECT 1 FROM session_waits pause WHERE pause.session_id = s.id AND pause.resumed_session_id IS NOT NULL) AS continued
    FROM agent_questions q JOIN cards c ON c.id = q.card_id AND c.project_id = q.project_id
    JOIN sessions s ON s.id = q.session_id AND s.card_id = q.card_id AND s.project_id = q.project_id
    JOIN agents a ON a.id = s.agent_id
    LEFT JOIN agent_question_answers answer ON answer.id = q.answer_id
    WHERE q.id = ?`).get(id) as Row | undefined;
}

function mayRevise(store: StudioStore, row: Row): boolean {
  return Boolean(row.answer_id) && (row.delivery === 'prepared' || row.delivery_block === 'unverified') && !row.taken && !row.replaced && !row.card_archived_at
    && row.session_state !== 'running' && store.latestSession(row.card_id)?.state !== 'running';
}

function asQuestion(store: StudioStore, row: Row): AgentQuestion {
  return {
    id: row.id, projectId: row.project_id, cardId: row.card_id, cardTitle: row.card_title,
    sessionId: row.session_id, agentName: row.agent_name, cardRevision: row.card_revision,
    currentRevision: row.current_revision, workRevision: row.work_revision, cardChanged: row.card_changed === 1, cardArchived: Boolean(row.card_archived_at), sessionState: row.session_state, question: row.question,
    askedAt: row.asked_at, answerId: row.answer_id, answer: row.answer, answerSource: row.answer_source,
    answeredAt: row.answered_at, delivery: row.taken ? 'delivered' : row.delivery, deliveredAt: row.delivered_at,
    deliveryNote: row.taken || row.delivery_block && row.delivery === 'prepared' || row.replaced ? null : row.delivery_note,
    ...(row.taken && { receivedLater: true }),
    ...(row.standalone && { standalone: true }),
    ...(row.replaced && { replaced: true }),
    ...(mayRevise(store, row) && { canRevise: true, ...(row.delivery_block && { blocked: row.delivery_block }) }),
    receivable: row.delivery === 'open' && !row.answer_id && !row.card_archived_at && row.session_state === 'running' &&
      !row.card_changed && store.latestSession(row.card_id)?.id === row.session_id,
    paused: row.paused === 1, ended: row.ended === 1, inRound: row.in_round === 1, oneShot: row.one_shot === 1, continued: row.continued === 1,
  };
}

export function agentQuestions(store: StudioStore, projectId: string): AgentQuestion[] {
  store.project(projectId);
  // A full history page must not hide a correction that prevents the next start.
  const rows = store.db.prepare(`WITH inbox AS (
    SELECT q.id, q.asked_at,
      CASE WHEN ${OPEN_SQL} THEN 0
        WHEN ${BLOCKED_SQL} THEN 1
        WHEN q.answer_id IS NULL THEN 2 ELSE 3 END AS urgency
    ${INBOX_SQL}
  ) SELECT id FROM inbox ORDER BY urgency, asked_at DESC, id DESC
    LIMIT max(100, (SELECT count(*) FROM inbox WHERE urgency <= 1))`)
    .all(projectId) as Array<{ id: string }>;
  return rows.map((row) => questionRow(store, row.id)).filter((row): row is Row => Boolean(row)).map((row) => asQuestion(store, row));
}

/** The badge, waiting cards and visible inbox count the same open questions and blocked corrections. */
export function agentQuestionDecisionCount(store: StudioStore, projectId: string): number {
  store.project(projectId);
  return store.db.prepare(`SELECT COUNT(*) ${NEEDS_PERSON_SQL}`).pluck().get(projectId) as number;
}

export const waitingQuestionCards = (store: StudioStore, projectId: string) =>
  store.db.prepare(`SELECT DISTINCT q.card_id ${NEEDS_PERSON_SQL}`).pluck().all(projectId) as string[];

/** Across all local projects: every question that a person still has to answer, also for a run that was paused meanwhile. */
export function openAgentQuestions(db: Database.Database): Array<{ id: string; projectId: string; cardId: string; title: string; sessionId: string; question: string; askedAt: string }> {
  return db.prepare(`SELECT q.id, q.project_id AS projectId, q.card_id AS cardId, c.title, q.session_id AS sessionId, q.question, q.asked_at AS askedAt
    FROM agent_questions q JOIN cards c ON c.id = q.card_id AND c.project_id = q.project_id
    JOIN sessions s ON s.id = q.session_id AND s.card_id = q.card_id AND s.project_id = q.project_id
    WHERE ${OPEN_SQL} ORDER BY q.asked_at, q.id`).all() as ReturnType<typeof openAgentQuestions>;
}

/** What the run asked with which the current step of this route ended. The route waits for a person then, it did not fail. */
export const routeQuestion = (db: Database.Database, workflowId: string) => db.prepare(`SELECT q.id, q.question AS text, q.card_revision AS revision FROM workflow_progress asked
  JOIN sessions s ON s.id = asked.session_id JOIN agent_questions q ON q.session_id = s.id JOIN cards c ON c.id = q.card_id
  WHERE asked.workflow_id = ? AND ${ENDED_SQL} ORDER BY q.asked_at, q.id LIMIT 1`).get(workflowId) as { id: string; text: string; revision: number } | undefined;

/** Across all local projects: the oldest question that each running agent provably still waits on. */
export function receivableAgentQuestions(db: Database.Database): Array<{ id: string; projectId: string; cardId: string; sessionId: string; askedAt: string }> {
  return db.prepare(`SELECT q.id, q.project_id AS projectId, q.card_id AS cardId, q.session_id AS sessionId, min(q.asked_at) AS askedAt
    FROM agent_questions q JOIN cards c ON c.id = q.card_id AND c.project_id = q.project_id
    JOIN sessions s ON s.id = q.session_id AND s.card_id = q.card_id AND s.project_id = q.project_id
    WHERE ${RECEIVABLE_SQL} GROUP BY q.session_id ORDER BY askedAt, q.id`)
    .all() as Array<{ id: string; projectId: string; cardId: string; sessionId: string; askedAt: string }>;
}

/** The local token bridge supplies the session ID; the agent cannot select another card or run. */
export function recordAgentQuestion(store: StudioStore, input: { sessionId: string; requestId: string; question: string }): AgentQuestion {
  if (!input || typeof input.sessionId !== 'string' || typeof input.requestId !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.requestId)
    || typeof input.question !== 'string' || !input.question.trim() || input.question.length > 2_000 || /\0/.test(input.question)) {
    throw new Error('Invalid agent question.');
  }
  return store.db.transaction(() => {
    const session = store.session(input.sessionId);
    if (session.state !== 'running') throw new Error('The session is no longer running.');
    const card = store.card(session.cardId);
    if (card.projectId !== session.projectId || card.archivedAt) throw new Error('The session card is unavailable.');
    // The card as the agent read it, while it still asks for the same.
    const revision = store.db.prepare(`SELECT content_revision FROM session_card_revisions r WHERE session_id = ? AND card_id = ? AND ${fitsCard('r')}`)
      .pluck().get(session.id, card.id) as number | undefined;
    if (revision === undefined) throw new Error('The card changed after this session started.');
    const existing = store.db.prepare('SELECT id, question FROM agent_questions WHERE session_id = ? AND request_id = ?')
      .get(session.id, input.requestId) as { id: string; question: string } | undefined;
    if (existing) {
      if (existing.question !== input.question.trim()) throw new Error('Request ID already belongs to a different question.');
      return asQuestion(store, questionRow(store, existing.id)!);
    }
    const count = store.db.prepare('SELECT COUNT(*) AS count FROM agent_questions WHERE session_id = ?').get(session.id) as { count: number };
    if (count.count >= 20) throw new Error('This session already recorded 20 questions.');
    const id = randomUUID();
    store.db.prepare(`INSERT INTO agent_questions (id, project_id, card_id, session_id, request_id, card_revision, question, asked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, card.projectId, card.id, session.id, input.requestId, revision, input.question.trim(), new Date().toISOString());
    return asQuestion(store, questionRow(store, id)!);
  }).immediate();
}

function assertReceivable(store: StudioStore, row: Row): void {
  if (row.card_archived_at) throw new Error(`Card ${row.card_id} is archived.`);
  if (row.session_state !== 'running') throw new Error(`Session ${row.session_id} is no longer running.`);
  if (row.card_changed) throw new Error(`Card ${row.card_id} changed since the question was asked.`);
  const latest = store.latestSession(row.card_id);
  if (latest?.id !== row.session_id) throw new Error(`Card ${row.card_id} now has a different session.`);
}

function terminalLine(value: string): string {
  // A shared answer is one terminal message even when the stored text has line breaks or escapes.
  return JSON.stringify(value.replace(/[\u0000-\u001f\u007f]/g, ' '));
}

function terminalMessage(row: Row, answer: string): string {
  return `[Branchloom answer for question ${row.id}] Original question: ${terminalLine(row.question)}. Decision: ${terminalLine(answer)}. Please confirm in your work whether you applied this decision.`;
}

/** The run of the current step ended undone, and the person has answered all it asked. No later run has these answers yet. */
export const answersWait = (db: Database.Database, workflowId: string): boolean => !routeQuestion(db, workflowId) && db.prepare(`SELECT 1 FROM workflow_progress asked
  JOIN workflows route ON route.id = asked.workflow_id JOIN sessions s ON s.id = asked.session_id
  JOIN agent_questions q ON q.session_id = s.id JOIN cards c ON c.id = q.card_id JOIN agent_question_answers answer ON answer.id = q.answer_id
  WHERE asked.workflow_id = ? AND asked.state = 'needs_review' AND asked.step_index = route.current_step AND route.state = 'paused' AND s.state = 'exited' AND s.exit_code = 0
    AND c.archived_at IS NULL AND ${questionFitsCard} AND q.delivery = 'prepared'
    AND NOT EXISTS (SELECT 1 FROM decision_replacements WHERE old_id = q.answer_id) AND NOT (${TAKEN_SQL})`).get(workflowId) !== undefined;

/** The reply belongs to a card, not to an arbitrary later session or its memory excerpts. */
export function waitingAnswers(db: Database.Database, cardId: string): { id: string; answerId: string }[] {
  return db.prepare(`SELECT q.id, a.id AS answerId FROM agent_questions q JOIN agent_question_answers a ON a.id = q.answer_id
    WHERE q.card_id = ? AND q.delivery <> 'delivered' AND NOT EXISTS (SELECT 1 FROM decision_replacements WHERE old_id = a.id)
      AND NOT ${answerReceived('a.created_at')}`).all(cardId) as { id: string; answerId: string }[];
}

/** A parallel step can already have launched the card whose timer fired. Stop the actual
 * blocked card's timer too, or the next poll could immediately retry the whole step. */
function stopForAnswer(db: Database.Database, cardId: string, message: string): never {
  const wait = limitWaits(db).find(item => item.cardId === cardId);
  if (wait) askAboutLimitWait(db, wait.sessionId, 'blocked', message);
  throw new Error(message);
}

const answerPause = {
  unverified: 'Bei einer früheren Antwort ist die Zustellung unklar. Prüfe sie unter Entscheidungen → Dieses Projekt → Agentenfragen.',
  size: 'Die Antworten passen nicht in den Auftrag. Kürze sie unter Entscheidungen → Dieses Projekt → Agentenfragen und starte erneut.',
  sensitive: 'Eine Rückfrage oder Antwort enthält möglicherweise vertrauliche Angaben. Prüfe sie unter Entscheidungen → Dieses Projekt → Agentenfragen.',
};

/** Refresh just the two current notices, without releasing the hold or erasing an unrelated failure.
 * A failed restart can already have cleared the session on the pending row. */
function noteCorrectedAnswers(db: Database.Database, row: Row): void {
  if (!row.delivery_block || row.delivery_block === 'resume') return;
  const wait = limitWaits(db).find(item => item.cardId === row.card_id);
  if (!wait || wait.ask !== 'blocked' || wait.detail !== answerPause[row.delivery_block]) return;
  if (db.prepare(`SELECT 1 ${NEEDS_PERSON_SQL} AND q.card_id = ? LIMIT 1`).get(row.project_id, row.card_id)) return;

  const detail = 'Antworten gespeichert. Beim Fortsetzen prüft Branchloom den Auftrag erneut.';
  db.prepare('UPDATE session_limit_waits SET detail = ? WHERE session_id = ?').run(detail, wait.sessionId);
  db.prepare(`UPDATE workflow_start_errors SET message = ? WHERE message = ? AND workflow_id IN (
    SELECT w.id FROM session_usage_origins o JOIN workflows w ON w.id = o.workflow_id
    JOIN workflow_progress p ON p.workflow_id = w.id AND p.step_index = w.current_step
    WHERE o.session_id = ? AND w.state = 'paused' AND p.card_id = ?
      AND (p.session_id = o.session_id OR p.session_id IS NULL AND p.state = 'pending')
      AND NOT EXISTS (SELECT 1 ${NEEDS_PERSON_SQL} AND q.card_id IN (
        SELECT card_id FROM workflow_progress WHERE workflow_id = w.id AND step_index = w.current_step)))`)
    .run(detail, wait.detail, wait.sessionId, row.card_id, row.project_id);
}

/** An earlier version could have sent an excerpt or a full answer. Only the person can resolve that ambiguity. */
export function requireConfirmedAnswers(db: Database.Database, cardId: string): void {
  if (db.prepare(`SELECT 1 FROM agent_questions q WHERE q.card_id = ? AND q.delivery_block = 'unverified'
      AND NOT EXISTS (SELECT 1 FROM decision_replacements WHERE old_id = q.answer_id)`).get(cardId))
    stopForAnswer(db, cardId, answerPause.unverified);
}

/** Remember why a start stopped even if it never created a session. No text is copied. */
export function holdAnswers(db: Database.Database, cardId: string, pending: readonly { id: string; answerId: string }[],
  reason: NonNullable<AgentQuestion['blocked']>): never {
  const block = db.prepare(`UPDATE agent_questions SET delivery_block = ? WHERE card_id = ? AND id = ? AND answer_id = ? AND delivery = 'prepared'`);
  db.transaction(() => {
    for (const { id, answerId } of pending) block.run(reason, cardId, id, answerId);
  })();
  if (reason === 'resume') stopForAnswer(db, cardId, 'Das Gespräch kennt deine Antworten noch nicht. Starte die Karte mit einem neuen Auftrag.');
  if (reason === 'sensitive') stopForAnswer(db, cardId, answerPause.sensitive);
  return stopForAnswer(db, cardId, answerPause.size);
}

/** Correct only the selected question, even when the answer was shared with other cards.
 * Saving a correction neither sends terminal input nor restarts a workflow. */
function reviseAnswer(store: StudioStore, input: AnswerAgentQuestions): AgentQuestion[] {
  return store.db.transaction(() => {
    const row = input.questionIds.length === 1 && questionRow(store, input.questionIds[0]!);
    const seen = input.expectedRevisions[input.questionIds[0]!]!;
    if (!row || row.project_id !== input.projectId || !row.answer_id || input.expectedAnswerId !== row.answer_id ||
        !Number.isSafeInteger(seen) || seen < row.work_revision || seen > row.current_revision || !mayRevise(store, row))
      throw new Error('Diese Antwort lässt sich nicht mehr ändern. Aktualisiere die Fragen.');
    assertNoWorkflowRound(store.db, row.project_id);
    const answer = input.answer.trim();
    if (input.standalone !== undefined && typeof input.standalone !== 'boolean') throw new Error('Ungültige Auswahl.');
    const standalone = Boolean(row.standalone) || input.standalone === true;
    if (answer === row.answer && standalone === Boolean(row.standalone) && row.delivery_block !== 'unverified')
      throw new Error('Die Antwort ist unverändert.');
    if (scanModelContext([{ field: 'Antwort', text: answer }]).length)
      throw new Error('Die Antwort enthält möglicherweise vertrauliche Angaben. Entferne sie vor dem Speichern.');
    const id = randomUUID();
    store.db.prepare(`INSERT INTO agent_question_answers (id, project_id, answer, source, created_at, standalone, original_id)
      SELECT ?, project_id, ?, 'user', ?, ?, COALESCE(original_id, id) FROM agent_question_answers WHERE id = ? AND project_id = ?`)
      .run(id, answer, new Date().toISOString(), standalone ? 1 : 0, row.answer_id, row.project_id);
    store.db.prepare("UPDATE agent_questions SET answer_id = ?, delivery = 'prepared', delivery_block = NULL, delivery_note = NULL WHERE id = ?")
      .run(id, row.id);
    noteCorrectedAnswers(store.db, row);
    return [asQuestion(store, questionRow(store, row.id)!)];
  }).immediate();
}

/** Prepare once, then send to each exact live session. A crash never silently replays a prepared answer.
 * A run that works off its task takes no input: the answer lies ready for the next one. Where the run has ended, `goOn` starts its step again, but never a card of a work round. */
export function answerAgentQuestions(store: StudioStore, input: AnswerAgentQuestions,
  send: (sessionId: string, text: string) => void, goOn?: (workflowId: string) => void): AgentQuestion[] {
  if (!input || typeof input.projectId !== 'string' || !Array.isArray(input.questionIds)
    || input.questionIds.length < 1 || input.questionIds.length > 12
    || input.questionIds.some((id) => typeof id !== 'string' || !id)
    || new Set(input.questionIds).size !== input.questionIds.length
    || !input.expectedRevisions || typeof input.expectedRevisions !== 'object'
    || Array.isArray(input.expectedRevisions) || typeof input.answer !== 'string'
    || !input.answer.trim() || input.answer.length > 4_000 || /\0/.test(input.answer)) {
    throw new Error('Invalid shared answer.');
  }
  if (input.expectedAnswerId !== undefined) return reviseAnswer(store, input);
  const text = input.answer.trim(), ended = new Map<string, string | null>();
  const prepared = store.db.transaction(() => {
    store.project(input.projectId);
    const rows = input.questionIds.map((id) => questionRow(store, id));
    if (rows.some((row) => !row || row.project_id !== input.projectId)) throw new Error('Question belongs to another project or no longer exists.');
    const questions = rows as Row[];
    if (questions.length > 1 && new Set(questions.map((row) => row.card_id)).size < 2) {
      throw new Error('Select questions from at least two different cards.');
    }
    for (const row of questions) {
      if (row.answer_id || row.delivery !== 'open') throw new Error('A selected question is already answered.');
      if (input.expectedRevisions[row.id] !== row.card_revision) throw new Error('Question revision changed; refresh the inbox.');
      if (row.ended && goOn) {
        ended.set(row.id, row.in_round ? null : store.db.prepare("SELECT workflow_id FROM workflow_progress WHERE session_id = ? AND state = 'needs_review'").pluck().get(row.session_id) as string);
        continue;
      }
      assertReceivable(store, row);
      if (!row.one_shot && terminalMessage(row, text).length > 10_000) throw new Error('Shared answer is too long for this terminal session.');
    }
    const id = randomUUID();
    store.db.prepare("INSERT INTO agent_question_answers (id, project_id, answer, source, created_at) VALUES (?, ?, ?, 'user', ?)")
      .run(id, input.projectId, text, new Date().toISOString());
    // The terminal write and its receipt cannot commit atomically. A crash between them leaves an explicit confirmation.
    const update = store.db.prepare("UPDATE agent_questions SET answer_id = ?, delivery = 'prepared', delivery_block = ? WHERE id = ? AND answer_id IS NULL");
    for (const row of questions) update.run(id, row.one_shot || ended.has(row.id) ? null : 'unverified', row.id);
    return questions.map((row) => row.id);
  }).immediate();
  for (const workflowId of new Set(ended.values())) {
    if (!workflowId) continue;
    // The same run may have asked more. Its next one shall know all answers.
    if (routeQuestion(store.db, workflowId)) continue;
    const { session_id: run } = questionRow(store, [...ended].find(([, route]) => route === workflowId)![0])!;
    // Without a free place the card starts later. Until then the answer only lies ready.
    try { goOn!(workflowId); }
    catch (error) {
      store.db.prepare("UPDATE agent_questions SET delivery_note = ? WHERE session_id = ? AND delivery = 'prepared'")
        .run(error instanceof Error ? error.message.slice(0, 300) : 'Start failed.', run);
    }
  }
  for (const id of prepared) {
    const row = questionRow(store, id)!;
    if (ended.has(id) || row.one_shot) continue;
    try {
      assertReceivable(store, row);
      send(row.session_id, terminalMessage(row, text));
      store.db.prepare("UPDATE agent_questions SET delivery = 'delivered', delivered_at = ?, delivery_note = NULL, delivery_block = NULL WHERE id = ? AND delivery = 'prepared'")
        .run(new Date().toISOString(), id);
    } catch (error) {
      const note = error instanceof Error ? error.message.slice(0, 300) : 'Delivery failed.';
      const stale = /not running|changed|different session|archived/i.test(note);
      store.db.prepare("UPDATE agent_questions SET delivery = ?, delivery_note = ?, delivery_block = 'unverified' WHERE id = ? AND delivery = 'prepared'")
        .run(stale ? 'stale' : 'failed', note, id);
    }
  }
  return prepared.map((id) => asQuestion(store, questionRow(store, id)!));
}

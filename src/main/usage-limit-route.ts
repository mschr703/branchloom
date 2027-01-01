import type Database from 'better-sqlite3';
import type { Session, Workflow } from '../shared/types';
import { queueWorkflowIds } from '../shared/queue-cards';
import { queueGoesOnAfterLimit, queueStoppedAtLimitSql } from '../shared/usage-limit';
import { waitingAnswers } from './agent-questions';
import { assertCardApiContractResume } from './api-contract';
import { assertCardComponentChoiceResume } from './card-component-choice';
import { keepsClaudeConversation } from './claude-jsonl';
import type { ProjectQueueEngine } from './queue';
import type { StudioStore } from './store';
import { coordinationForCard } from './team-coordination';
import { correctedAnswersNotice, limitContinueEnabled, limitWait, limitWaits, shownLimitWait } from './usage-limit-wait';
import type { WorkflowEngine } from './workflows';
import { assertBasisResume } from './worktree-basis-receipts';

/**
 * Workflows that only wait for the limit. Their cards already say when they continue or what is needed, so nothing
 * else asks about them. A further card of the step that needs a review for another reason keeps the workflow listed.
 */
export const limitedWorkflows = `SELECT w.id FROM workflows w JOIN workflow_progress p ON p.workflow_id = w.id AND p.step_index = w.current_step
  LEFT JOIN session_limit_waits l ON l.session_id = p.session_id AND l.ended_at IS NULL
  WHERE w.state = 'paused' AND NOT EXISTS (SELECT 1 FROM workflow_start_errors e WHERE e.workflow_id = w.id)
  GROUP BY w.id HAVING SUM(p.state = 'needs_review') > 0 AND SUM(p.state = 'needs_review' AND l.session_id IS NULL OR p.state = 'manual_wait') = 0`;

/** Workflows that go on by themselves, unlike those that need an answer first or for which going on is switched off. */
export const plannedWorkflows = `SELECT id FROM (${limitedWorkflows}) WHERE id NOT IN (
  SELECT p.workflow_id FROM workflow_progress p JOIN session_limit_waits l ON l.session_id = p.session_id AND l.ended_at IS NULL
  WHERE l.ask IS NOT NULL OR l.approved = 0 AND EXISTS (SELECT 1 FROM device_limit_continue_settings WHERE enabled = 0))`;

/** Queues that stopped with such workflows. The cards ask first, and the queue is a question of its own only after that. */
export const limitedQueues = `SELECT project_id FROM project_queues WHERE state = 'paused'
  AND ${queueStoppedAtLimitSql('pause_reason')} AND active_workflow_id IN (${limitedWorkflows})
  AND NOT EXISTS (SELECT 1 FROM json_each(more_active_json) more WHERE more.value NOT IN (${limitedWorkflows}))`;

type Rows = ReturnType<StudioStore['workflowProgress']>;

/** The step a one-shot run belongs to, as long as only this step can go on with its conversation. */
export function limitedStep(store: StudioStore, session: Session): { workflow: Workflow; rows: Rows } | null {
  const id = store.db.prepare(`SELECT w.id FROM session_usage_origins o JOIN workflows w ON w.id = o.workflow_id
    WHERE o.session_id = ? AND w.state IN ('paused', 'running')
      AND NOT EXISTS (SELECT 1 FROM workflow_round_attempts a WHERE a.session_id = o.session_id)`).pluck().get(session.id) as string | undefined;
  if (!id) return null;
  const workflow = store.workflow(id);
  const rows = store.workflowProgress(id, workflow.currentStep);
  const row = rows.find(item => item.cardId === session.cardId);
  // Without a session the step was already released for a new start that did not happen yet.
  const open = row && (row.sessionId === session.id ? row.state === 'needs_review' : row.sessionId === null && row.state === 'pending');
  return open && !workflow.queueSkip ? { workflow, rows } : null;
}

/** A workflow click has no session ID. Find one current wait for this step, even
 * after a failed launch cleared progress IDs or another card also needs review. */
export function limitedWorkflowSession(store: StudioStore, workflow: Workflow): Session | undefined {
  if (workflow.state !== 'paused') return;
  for (const wait of limitWaits(store.db)) {
    if (!workflow.cardIds.includes(wait.cardId)) continue;
    const session = store.session(wait.sessionId);
    if (limitedStep(store, session)?.workflow.id === workflow.id) return session;
  }
}

/** A fresh start check can stop a corrected answer before the runner sees it.
 * Only replace that card's temporary notice, never a parallel card's decision. */
export function noteBlockedContinuations(store: StudioStore, workflowId: string, reasons: ReadonlyMap<string, string>): void {
  if (!reasons.size) return;
  for (const wait of limitWaits(store.db)) {
    const reason = reasons.get(wait.cardId);
    if (!reason || wait.ask !== 'blocked') continue;
    const step = limitedStep(store, store.session(wait.sessionId));
    if (step?.workflow.id !== workflowId || step.workflow.state !== 'paused') continue;
    store.db.prepare(`UPDATE session_limit_waits SET resume_blocker = ?
      WHERE session_id = ? AND ended_at IS NULL AND resume_at IS NULL AND ask = 'blocked' AND detail = ?`)
      .run(reason.slice(0, 500), wait.sessionId, correctedAnswersNotice);
  }
}

/** What the conversation does not know. It must not go on as if nothing had happened. */
function assertSameWork(store: StudioStore, session: Session): void {
  if (session.worktreePath && store.cardWorktree(session.cardId)?.path !== session.worktreePath)
    throw new Error('Der Arbeitsordner der Karte hat sich geändert.');
  // One-shot runs are normally never continued, so the check skips them unless it is told otherwise.
  assertBasisResume(store, { ...session, codexEphemeral: false });
  assertCardApiContractResume(store, session.cardId, session.id);
  assertCardComponentChoiceResume(store, session.cardId, session.id, store.project(session.projectId).path);
}

/**
 * What the next run of this step does with its conversation. `id`: go on there. The whole task is only given again if it
 * has changed or an answer waits. Null: a new conversation that stays on this computer, so that it can go on after a limit. Undefined: none is kept.
 */
export function stepConversation(store: StudioStore, workflow: Workflow, cardId: string, agentId: string):
  { id: string | null; changed?: boolean; sessionId?: string } | undefined {
  const agent = store.agent(agentId);
  if (agent.kind !== 'codex' && !(agent.kind === 'claude' && keepsClaudeConversation(agent.args)) || coordinationForCard(store, cardId)) return undefined;
  const wait = limitWaits(store.db).find(item => item.cardId === cardId);
  const session = wait && store.session(wait.sessionId);
  if (session?.codexThreadId && session.codexEphemeral && session.agentId === agentId && limitedStep(store, session)?.workflow.id === workflow.id) {
    try {
      assertSameWork(store, session);
      return { id: session.codexThreadId, changed: wait!.revised || waitingAnswers(store.db, cardId).length > 0, sessionId: session.id };
    } catch { /* A new conversation starts with the folder and the agreements as they are now. */ }
  }
  return limitContinueEnabled(store.db) ? { id: null } : undefined;
}

/** Lets views say that a paused workflow only waits for the limit. */
export function markLimitedWorkflows(db: Database.Database, workflows: Workflow[]): Workflow[] {
  const limited = new Set(db.prepare(limitedWorkflows).pluck().all() as string[]);
  if (!limited.size) return workflows;
  const waits = limitWaits(db);
  return workflows.map(workflow => {
    const own = limited.has(workflow.id) ? waits.filter(wait => workflow.cardIds.includes(wait.cardId)) : [];
    // What needs a decision comes first, then the card that waits longest. The step goes on with all of them.
    const shown = own.find(wait => wait.ask) ?? own.at(-1);
    return shown ? { ...workflow, limitWait: shownLimitWait(shown) } : workflow;
  });
}

export interface LimitRoutes { workflows: Pick<WorkflowEngine, 'continueAfterLimit'>; queue: Pick<ProjectQueueEngine, 'continueAfterLimit'> }

const NOT_WAITING = 'Dieser Lauf wartet nicht mehr auf sein Nutzungslimit.';

/** A timer or a click releases the entire step. A failed launch can already have
 * cleared the session ID on a pending row. The process check reads the whole card. */
export async function checkLimitedProcesses(store: StudioStore, session: Session, check: (id: string) => Promise<void>): Promise<boolean> {
  const scope = () => {
    if (!store.db.open) return;
    const step = limitedStep(store, session);
    if (!step) return;
    const waits = new Map(limitWaits(store.db).map(wait => [wait.cardId, wait]));
    if (waits.get(session.cardId)?.sessionId !== session.id) return;
    const { workflow, rows } = step;
    const checks = rows.filter(row => row.state === 'needs_review' || row.state === 'pending').map(row => ({
      cardId: row.cardId, sessionId: row.sessionId ?? store.latestSession(row.cardId)?.id, wait: waits.get(row.cardId),
    }));
    const queue = store.projectQueue(workflow.projectId);
    return { workflow: workflow.id, step: workflow.currentStep, state: workflow.state, updated: workflow.updatedAt,
      queue: queue.state, pause: queue.pauseReason, rows, checks };
  };
  const before = scope();
  if (!before) return false;
  // Never apply a stale result to a cancelled wait, a new approval or different cards.
  const current = () => JSON.stringify(before) === JSON.stringify(scope());
  try {
    for (const { sessionId } of before.checks) if (sessionId) await check(sessionId);
  } catch (error) {
    if (!current()) return false;
    throw error;
  }
  return current();
}

export async function resumeLimitedStep(store: StudioStore, routes: LimitRoutes, session: Session, check: (id: string) => Promise<void>): Promise<Session> {
  if (!await checkLimitedProcesses(store, session, check)) throw new Error('Der Ablauf wurde inzwischen geändert.');
  return continueLimitedRun(store, routes, session.id, 'person');
}

/**
 * Goes on with the step of a one-shot run and with the queue that stopped with it. A plan never decides anything:
 * whatever is not exactly as it was when the limit came ends in an error, and the card then asks the person.
 */
export function continueLimitedRun(store: StudioStore, routes: LimitRoutes, sessionId: string, by: 'plan' | 'person'): Session {
  const session = store.session(sessionId);
  const step = limitWait(store.db, sessionId) && limitedStep(store, session);
  if (!step) throw new Error(NOT_WAITING);
  const { workflow, rows } = step;
  assertSameWork(store, session);
  const queue = store.projectQueue(workflow.projectId);
  const queued = queueWorkflowIds(queue).includes(workflow.id);
  if (by === 'plan') {
    if (workflow.state !== 'paused' || workflow.pauseReason !== 'review') throw new Error('Der Ablauf wurde inzwischen geändert.');
    if (store.db.prepare('SELECT 1 FROM queue_runs WHERE workflow_id = ?').get(workflow.id) && !(queued && (queue.state === 'running' || queue.state === 'paused' && queueGoesOnAfterLimit(queue.pauseReason))))
      throw new Error('Die Warteschlange dieser Karte wurde inzwischen angehalten oder ausgeschaltet.');
  }
  const waiting = rows.filter(row => row.state === 'needs_review').map(row => row.sessionId);
  if (waiting.some(id => !id || !limitWait(store.db, id))) throw new Error('Eine andere Karte dieses Schritts braucht zuerst deine Entscheidung.');
  // The limit belongs to the account. When one card can go on, the others of this step can as well.
  routes.workflows.continueAfterLimit(workflow.id, by);
  if (queued) routes.queue.continueAfterLimit(workflow.projectId);
  return store.latestSession(session.cardId) ?? session;
}

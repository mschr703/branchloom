import type { DeviceLeftover, DevicePaused, DeviceProjectLimit, DeviceRunning, DeviceRunOverview, DeviceWaiting } from '../shared/device-runs';
import { WAITING_FOR_GIT, type QueueWidth } from '../shared/queue-cards';
import type { Workflow } from '../shared/types';
import { receivableAgentQuestions } from './agent-questions';
import { answerPauseMinutes, answerPauses, answerWait } from './answer-pause';
import { deviceRunCount, deviceRunLimit, heldMemberRuns, heldReviews, slotLine } from './device-runs';
import { wireframeStartBlockReason } from './card-wireframe-gate';
import { SlowGit, withBranchLook } from './git-defaults';
import { knownLeftovers, programName } from './leftover-processes';
import { occupiedSessions, pendingExits } from './local-session-occupancy';
import { cardRunGate, projectRunCapacity } from './parallel-runs';
import { studioWait } from './roblox-studio';
import { queueMissingCode, queueMissingCodeText, WAITING_GIT_INTEGRATION } from './queue-git-dependencies';
import { queueWidth } from './queue-width';
import type { QueueLineCard, StudioStore } from './store';
import { returnedQueueRuns } from './queue-holds';
import { limitedQueues, limitedWorkflows } from './usage-limit-route';
import { keepAwakeEnabled } from './keep-awake';
import { limitContinueEnabled, limitWaits, shownLimitWait } from './usage-limit-wait';

const SHOWN_PAUSED = 50;
/** Checking every card of a long route would block the app without telling more. */
const SHOWN_PER_ROUTE = 5;

function runningRows(store: StudioStore): DeviceRunning[] {
  const questions = new Map(receivableAgentQuestions(store.db).map(item => [item.sessionId, { id: item.id, askedAt: item.askedAt }]));
  const local = store.db.prepare(`SELECT session.id, session.project_id AS projectId, project.name AS projectName, session.card_id AS cardId,
      card.title, agent.name AS agentName, session.started_at AS startedAt, session.state = 'stopped' AS stopping,
      saved.last_output_at AS lastOutputAt
    FROM ${occupiedSessions} session JOIN sessions saved ON saved.id = session.id
    JOIN projects project ON project.id = session.project_id JOIN cards card ON card.id = session.card_id
    LEFT JOIN agents agent ON agent.id = saved.agent_id
    ORDER BY session.started_at, session.id`).all(pendingExits(store.db)) as Array<Omit<DeviceRunning, 'kind' | 'question' | 'wait' | 'stopping'> & { stopping: number }>;
  // A team hosted on this device keeps its cards here. Everything else stays unnamed instead of guessed.
  const known = store.db.prepare(`SELECT card.title, project.name FROM cards card JOIN projects project ON project.id = card.project_id
    WHERE card.id = ? AND card.project_id = ?`);
  return [
    ...local.map(row => {
      const question = questions.get(row.id) ?? null;
      return { ...row, kind: 'session' as const, stopping: row.stopping === 1, question,
        wait: question && answerWait(store, row.id, question.askedAt, row.lastOutputAt) };
    }),
    ...heldMemberRuns(store.db).map(run => {
      const card = known.get(run.cardId, run.projectId) as { title: string; name: string } | undefined;
      return { id: `${run.workspaceId}:${run.projectId}:${run.cardId}`, kind: 'member' as const, workspaceId: run.workspaceId,
        projectId: run.projectId, projectName: card?.name ?? null, cardId: run.cardId, title: card?.title ?? null, agentName: null,
        startedAt: run.startedAt, stopping: false, lastOutputAt: null, question: null, wait: null };
    }),
    ...heldReviews(store.db).map(({ stopping, ...review }) => {
      const card = known.get(review.cardId, review.projectId) as { title: string; name: string } | undefined;
      return { ...review, kind: 'review' as const, projectName: card?.name ?? null, title: card?.title ?? null, stopping: stopping(), lastOutputAt: null, question: null, wait: null };
    }),
  ];
}

/** Local copies of a project that moved to a team are history, not work of this device. */
function activeProjects(store: StudioStore): Map<string, string> {
  const moved = store.db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'project_team_transfers'").get();
  const rows = store.db.prepare(`SELECT id, name FROM projects ${moved
    ? 'WHERE id NOT IN (SELECT project_id FROM project_team_transfers WHERE remote_id IS NOT NULL)' : ''}`).all() as Array<{ id: string; name: string }>;
  return new Map(rows.map(row => [row.id, row.name]));
}

function waitingCards(store: StudioStore, flow: Workflow, projectName: string): DeviceWaiting[] {
  const step = flow.steps[flow.currentStep];
  const progress = store.workflowProgress(flow.id, flow.currentStep);
  const wait = slotLine(store.db).get(flow.id);
  const pending = progress.filter(row => row.state === 'pending');
  const shown = pending.slice(0, SHOWN_PER_ROUTE).flatMap((row, index): DeviceWaiting[] => {
    const card = store.card(row.cardId);
    const entry = { id: `${flow.id}:${card.id}`, kind: 'workflow' as const, projectId: flow.projectId, projectName, workflowId: flow.id,
      cardId: card.id, title: card.title, detail: null, position: null, since: wait?.since ?? null, behind: 0 };
    const serial = !step?.parallel && (index > 0 || progress.some(item => item.state === 'running'));
    if (serial) return [{ ...entry, reason: 'step', since: null }];
    if (wait) return [{ ...entry, reason: wait.reason, detail: wait.reason === 'studio' ? studioWait(store.db, flow.projectId) : null }];
    const detail = wireframeStartBlockReason(store, card.id) ?? cardRunGate(store, card.id).blockers.join(' ');
    // Between two steps nothing is missing. The next start follows by itself.
    return detail ? [{ ...entry, reason: 'prerequisite', detail }] : [];
  });
  const last = shown.at(-1);
  if (last) last.behind = Math.max(0, pending.length - SHOWN_PER_ROUTE);
  return shown;
}

/** What only Git can say about a running queue: how many cards it takes at once, which one comes next, and what that one waits for. */
export interface QueueHead { width: QueueWidth; next: { id: string; free: boolean; waitsFor: string } | null }

/** Null when Git does not answer. */
export function queueHead(store: StudioStore, projectId: string): QueueHead | null {
  try { return withBranchLook(() => readHead(store, projectId)); }
  catch (error) { if (error instanceof SlowGit) return null; throw error; }
}
function readHead(store: StudioStore, projectId: string): QueueHead {
  const width = queueWidth(store, projectId), route = store.projectQueue(projectId).templateWorkflowId;
  let first: QueueLineCard | undefined;
  for (const line of store.queueLine(projectId)) {
    if (!line.waits) return { width, next: { id: line.card.id, free: true, waitsFor: '' } };
    first ??= line;
  }
  if (!first) return { width, next: null };
  const { card: { id }, missing } = first;
  return { width, next: { id, free: false, waitsFor: cardRunGate(store, id).blockers.join(' ')
    || (missing ?? queueMissingCode(store, id, route)).map(queueMissingCodeText).join(' ') } };
}

function waitingQueue(store: StudioStore, projectId: string, projectName: string, { next, width }: QueueHead): DeviceWaiting | null {
  const line = store.queueCandidates(projectId, 20), card = next && store.queueableCards(projectId).find(item => item.id === next.id);
  // Git was asked a moment ago. If the card has started since then, the next reading knows more.
  if (!next || !card) return null;
  const queue = store.projectQueue(projectId);
  const wait = slotLine(store.db).get(`queue:${projectId}`);
  const retry = store.queueLaunchRetry(projectId);
  const entry = { id: `queue:${projectId}`, kind: 'queue' as const, projectId, projectName, workflowId: null, cardId: card.id, title: card.title,
    detail: null, position: null, since: wait?.since ?? null, behind: Math.max(0, line.length - 1) };
  if (wait) return { ...entry, reason: wait.reason, detail: wait.reason === 'studio' ? studioWait(store.db, projectId) : null };
  if (retry) return { ...entry, reason: 'retry', detail: queue.pauseReason };
  if (!next.free) return queue.pauseReason === WAITING_GIT_INTEGRATION ? { ...entry, reason: 'integration', detail: queue.pauseReason }
    : { ...entry, reason: 'prerequisite', detail: next.waitsFor };
  return { ...entry, reason: width.cards > 1 ? 'project' : 'queue' };
}

/** While Git does not answer, nobody can say which card is free. The first one still shows that the queue waits. */
function silentQueue(store: StudioStore, projectId: string, projectName: string): DeviceWaiting | null {
  const [first, ...others] = store.queueCandidates(projectId, 20);
  return first ? { id: `queue:${projectId}`, kind: 'queue', projectId, projectName, workflowId: null, cardId: first.id, title: first.title,
    reason: 'retry', detail: WAITING_FOR_GIT, position: null, since: null, behind: others.length } : null;
}

/** The number of the project counts, unless its queue can only take one card at a time. */
const queueLimit = (width: QueueWidth): DeviceProjectLimit['effective'] => ({ value: width.cards, source: width.cards > 1 ? 'project' : 'queue' });

/** A run whose process has not ended yet is still listed among the active ones. */
function pausedRows(store: StudioStore, projects: Map<string, string>, leaving: Set<string>): DevicePaused[] {
  const flows = store.db.prepare(`SELECT id, updated_at AS since FROM workflows WHERE state = 'paused'
    AND id NOT IN (SELECT workflow_id FROM queue_run_skips) AND id NOT IN (${limitedWorkflows}) AND id NOT IN (${returnedQueueRuns})`).all() as Array<{ id: string; since: string }>;
  const queues = store.db.prepare(`SELECT project_id AS id, pause_reason AS detail, updated_at AS since FROM project_queues
    WHERE state = 'paused' AND project_id NOT IN (${limitedQueues})`).all() as Array<{ id: string; detail: string | null; since: string }>;
  const sessions = store.db.prepare(`SELECT s.id, s.project_id AS projectId, s.card_id AS cardId, c.title, s.interrupted_at AS since FROM sessions s
    JOIN cards c ON c.id = s.card_id WHERE s.interrupted_at IS NOT NULL AND s.interruption_reviewed_at IS NULL`)
    .all() as Array<{ id: string; projectId: string; cardId: string; title: string; since: string }>;
  const stops = store.db.prepare('SELECT project_id AS id, requested_at AS since FROM project_run_pauses').all() as Array<{ id: string; since: string }>;
  const rows: DevicePaused[] = [
    ...flows.map(({ id, since }) => {
      const flow = store.workflow(id);
      return { id: `workflow:${id}`, kind: 'workflow' as const, projectId: flow.projectId, projectName: '', sourceId: id, title: flow.name,
        reason: flow.pauseReason ?? 'user' as const, detail: flow.startError?.message ?? null, since };
    }),
    ...queues.map(row => ({ id: `queue:${row.id}`, kind: 'queue' as const, projectId: row.id, projectName: '', sourceId: row.id, title: '',
      reason: 'queue' as const, detail: row.detail, since: row.since })),
    ...sessions.map(row => ({ id: `session:${row.id}`, kind: 'session' as const, projectId: row.projectId, projectName: '', sourceId: row.id, cardId: row.cardId,
      title: row.title, reason: 'interrupted' as const, detail: null, since: row.since })),
    ...answerPauses(store.db).filter(row => !leaving.has(row.sessionId)).map(row => ({ id: `answer:${row.sessionId}`, kind: 'session' as const, projectId: row.projectId, projectName: '',
      sourceId: row.sessionId, cardId: row.cardId, title: row.title, reason: 'answer' as const, detail: row.question, since: row.pausedAt,
      wait: { questionId: row.questionId, askedAt: row.askedAt, silentSince: row.silentSince, minutes: row.minutes } })),
    ...limitWaits(store.db).filter(row => !leaving.has(row.sessionId)).map(row => ({ id: `limit:${row.sessionId}`, kind: 'session' as const, projectId: row.projectId, projectName: '',
      sourceId: row.sessionId, cardId: row.cardId, title: row.title, reason: 'limit' as const, detail: null, since: row.reachedAt, limit: shownLimitWait(row) })),
    ...stops.map(row => ({ id: `project:${row.id}`, kind: 'project' as const, projectId: row.id, projectName: '', sourceId: row.id, title: '',
      reason: 'project' as const, detail: null, since: row.since })),
  ];
  return rows.filter(row => projects.has(row.projectId)).map(row => ({ ...row, projectName: projects.get(row.projectId)! }))
    .sort((left, right) => right.since.localeCompare(left.since) || left.id.localeCompare(right.id));
}

/** What the last check found. The agent itself and what it once started are separate entries. */
function leftoverRows(store: StudioStore, projects: Map<string, string>): DeviceLeftover[] {
  return knownLeftovers(store.db).filter(item => projects.has(item.projectId)).flatMap(item => [true, false].flatMap((certain): DeviceLeftover[] => {
    const processes = (certain ? item.own : item.candidates).map(entry => ({ pid: entry.pid, program: programName(entry.program), startedAt: new Date(entry.startedAt).toISOString() }));
    return processes.length ? [{ sessionId: item.sessionId, projectId: item.projectId, projectName: projects.get(item.projectId)!, cardId: item.cardId, title: item.title, certain, processes }] : [];
  }));
}

/** A route keeps its state while it waits for a slot. The mark lets views say so instead of showing a run. */
export function markWaitingWorkflows(db: StudioStore['db'], flows: Workflow[]): Workflow[] {
  const line = slotLine(db);
  return line.size ? flows.map(flow => line.has(flow.id) ? { ...flow, slotWait: line.get(flow.id)!.reason } : flow) : flows;
}

/** Tests by hand or by themselves, and those of the line that adopts results. */
function lastTest(store: StudioStore): string | null {
  return store.db.prepare(`SELECT max(at) FROM (SELECT coalesce(finished_at, started_at) AS at FROM card_test_runs
    UNION ALL SELECT coalesce(ended_at, started_at) FROM integration_test_runs)`).pluck().get() as string | null;
}

const runningQueues = (store: StudioStore) =>
  store.db.prepare("SELECT project_id FROM project_queues WHERE state = 'running' ORDER BY updated_at, project_id").pluck().all() as string[];

/** The queues whose next card depends on what Git says. While one waits for Git to answer again, it is not asked. */
export const queuesToAsk = (store: StudioStore): string[] => {
  const projects = activeProjects(store);
  return runningQueues(store).filter(id => projects.has(id) && store.projectQueue(id).pauseReason !== WAITING_FOR_GIT);
};

/**
 * Reads recorded state across all local projects. Nothing is started, paused or acknowledged here.
 * With `heads` the answers of Git are already there, and the app does not wait for a single one.
 */
export function deviceRunOverview(store: StudioStore, heads?: ReadonlyMap<string, QueueHead | null>): DeviceRunOverview {
  return store.db.transaction((): DeviceRunOverview => {
    const projects = activeProjects(store);
    const limit = deviceRunLimit(store.db);
    const running = runningRows(store);
    const flows = store.db.prepare("SELECT id, project_id AS projectId FROM workflows WHERE state = 'running' ORDER BY updated_at, id")
      .all() as Array<{ id: string; projectId: string }>;
    const queues = runningQueues(store).filter(id => projects.has(id)), toAsk = new Set(queuesToAsk(store));
    // Every question without an answer holds the app up, so there is one for each project at most.
    const known = new Map(queues.map(id => [id, !toAsk.has(id) ? null : heads ? heads.get(id) : queueHead(store, id)]));
    const line = [...slotLine(store.db)];
    const place = new Map(line.filter(([, wait]) => wait.reason === 'device').map(([key], index) => [key, index + 1]));
    const order = new Map(line.map(([key], index) => [key, index]));
    const key = (item: DeviceWaiting) => item.workflowId ?? item.id;
    const waiting = [
      ...flows.filter(row => projects.has(row.projectId))
        .flatMap(row => waitingCards(store, store.workflow(row.id), projects.get(row.projectId)!)),
      ...queues.flatMap((id) => {
        const head = known.get(id);
        // A queue that began while Git was asked says nothing yet.
        return (head ? waitingQueue(store, id, projects.get(id)!, head) : head === null ? silentQueue(store, id, projects.get(id)!) : null) ?? [];
      }),
    ].map(item => ({ ...item, position: item.reason === 'device' ? place.get(key(item)) ?? null : null }))
      .sort((left, right) => (order.get(key(left)) ?? line.length) - (order.get(key(right)) ?? line.length));
    const paused = pausedRows(store, projects, new Set(running.map(run => run.id)));
    const shown = new Set([...running.filter(run => run.kind === 'session').map(run => run.projectId), ...waiting.map(item => item.projectId)]);
    const limits = [...shown].map((projectId): DeviceProjectLimit => {
      const capacity = projectRunCapacity(store, projectId);
      const width = known.get(projectId)?.width;
      const own: DeviceProjectLimit['effective'] = width ? queueLimit(width) : { value: capacity, source: 'project' };
      return { projectId, projectName: projects.get(projectId) ?? store.project(projectId).name, capacity,
        running: running.filter(run => run.kind === 'session' && run.projectId === projectId).length,
        effective: limit !== null && limit <= own.value ? { value: limit, source: 'device' } : own };
    }).sort((left, right) => left.projectName.localeCompare(right.projectName));
    return { observedAt: new Date().toISOString(), limit, answerPauseMinutes: answerPauseMinutes(store.db), limitContinue: limitContinueEnabled(store.db), keepAwake: keepAwakeEnabled(store.db), occupied: deviceRunCount(store.db), running, waiting,
      leftovers: leftoverRows(store, projects), paused: paused.slice(0, SHOWN_PAUSED), morePaused: Math.max(0, paused.length - SHOWN_PAUSED), testedAt: lastTest(store), projects: limits };
  })();
}

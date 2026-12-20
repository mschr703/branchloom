import { createHash, randomUUID } from 'node:crypto';
import type { WorkflowPlanEndRequest, WorkflowPlanEndReview } from '../shared/workflow-plan-end';
import type { StudioStore } from './store';
import { runDependencyRows } from './parallel-runs';
import { projectRunPause } from './project-pause';
import { busyCards } from './team-coordination';
import { openWorkflowRound, workflowRoundGeneration } from './workflow-round-ledger';

const changed = 'Prüfe die Folgen erneut. Der Ablauf oder die Karten haben sich geändert.';
const busy = 'Beende laufende Arbeiten, die Arbeitsrunde und die Warteschlange vor dem Auflösen.';
const previews = new WeakMap<StudioStore, Map<string, { token: string; digest: string; expires: number }>>();

/** Only unfinished routes are released. Other links, files and all progress rows remain intact. */
function inspect(store: StudioStore, projectId: string, runId: string) {
  const { db } = store;
  const rows = db.prepare(`SELECT workflow_id, card_id FROM workflow_plan_members
    WHERE run_id = ? ORDER BY rowid`).all(runId) as { workflow_id: string; card_id: string }[];
  if (!rows.length) throw Error(changed);
  const links = new Map<string, string>();
  const entries = rows.map(({ workflow_id, card_id }) => {
    const flow = store.workflow(workflow_id);
    const card = store.card(card_id);
    if (flow.projectId !== projectId || card.projectId !== projectId || flow.plan?.runId !== runId
      || flow.cardIds.length !== 1 || flow.cardIds[0] !== card_id || flow.plan.after.some(id => !links.has(id))
      || !['draft','paused','done','running'].includes(flow.state)) throw Error(changed);
    links.set(flow.id, card.title);
    return { flow, card };
  });
  const queue = store.projectQueue(projectId);
  const pause = projectRunPause(store, projectId);
  if (queue.state !== 'off' || queue.activeWorkflowId || openWorkflowRound(db, projectId) || pause.running.length
    || busyCards(db, new Set(rows.map(row => row.card_id)))
    || db.prepare(`SELECT 1 FROM workflows WHERE project_id=@projectId AND state='running'
      UNION ALL SELECT 1 FROM command_terminals WHERE project_id=@projectId AND state='running'
      UNION ALL SELECT 1 FROM dev_environment_runs WHERE project_id=@projectId AND state IN ('starting','ready')
      UNION ALL SELECT 1 FROM workflow_progress WHERE state='running' AND workflow_id IN
        (SELECT workflow_id FROM workflow_plan_members WHERE run_id=@runId) LIMIT 1`).get({ projectId, runId }))
    throw Error(busy);
  if (!entries.some(({ flow }) => flow.state !== 'draft') || entries.every(({ flow }) => flow.state === 'done'))
    throw Error(changed);
  const independent = runDependencyRows(store, rows.map(row => row.card_id), true);
  const releases = entries.filter(({ flow }) => flow.state !== 'done').map(({ flow, card }) => ({
    cardId: card.id, title: card.title, remaining: flow.steps.length - flow.currentStep,
    predecessors: flow.plan!.after.map(id => links.get(id)!),
    kept: independent.filter(edge => edge.child_card_id === card.id).length,
  }));
  const summary = { projectId, runId, name: entries[0]!.flow.plan!.name, completed: entries.length - releases.length,
    releases, sharedProject: !!db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(projectId) };
  // Include changes invisible in the renderer, e.g. a card edit followed by undo or a later session.
  const cards = db.prepare(`SELECT c.content_revision,
    (SELECT s.id FROM sessions s WHERE s.card_id=c.id ORDER BY s.rowid DESC LIMIT 1) AS session,
    (SELECT e.id FROM card_schedule_events e WHERE e.card_id=c.id ORDER BY e.rowid DESC LIMIT 1) AS schedule
    FROM cards c JOIN workflow_plan_members m ON c.id=m.card_id WHERE m.run_id=? ORDER BY m.rowid`).all(runId);
  const progress = db.prepare(`SELECT p.* FROM workflow_progress p JOIN workflow_plan_members m
    ON p.workflow_id=m.workflow_id WHERE m.run_id=? ORDER BY p.rowid`).all(runId);
  const round = db.prepare('SELECT id FROM workflow_rounds WHERE run_id=? ORDER BY rowid DESC LIMIT 1').get(runId);
  const digest = createHash('sha256').update(JSON.stringify([summary, entries, cards, progress, independent, queue,
    pause, round, workflowRoundGeneration(db, projectId)])).digest('hex');
  return { summary, digest };
}

export function endWorkflowPlanRun(store: StudioStore, input: WorkflowPlanEndRequest): WorkflowPlanEndReview {
  if (!input || typeof input.projectId !== 'string' || typeof input.runId !== 'string'
    || (input.action !== 'preview' && (input.action !== 'end' || input.confirmed !== true || typeof input.token !== 'string')))
    throw Error(changed);
  const { projectId, runId } = input;
  const tickets = previews.get(store) ?? new Map<string, { token: string; digest: string; expires: number }>();
  previews.set(store, tickets);
  if (input.action === 'preview') {
    const { summary, digest } = store.db.transaction(() => inspect(store, projectId, runId))();
    const token = randomUUID();
    for (const [id, entry] of tickets) if (entry.expires <= Date.now()) tickets.delete(id);
    tickets.set(runId, { token, digest, expires: Date.now() + 180_000 });
    return { ...summary, token, endedAt: null };
  }
  const ticket = tickets.get(runId);
  if (!ticket || ticket.token !== input.token) throw Error(changed);
  tickets.delete(runId);
  return store.db.transaction(() => {
    const { summary, digest } = inspect(store, projectId, runId);
    if (digest !== ticket.digest || ticket.expires <= Date.now()) throw Error(changed);
    const endedAt = new Date().toISOString();
    const result = store.db.prepare(`UPDATE workflows SET state='cancelled', updated_at=?
      WHERE project_id=? AND state IN ('draft','paused') AND id IN (
        SELECT workflow_id FROM workflow_plan_members WHERE run_id=?)`).run(endedAt, projectId, runId);
    if (result.changes !== summary.releases.length) throw Error(changed);
    return { ...summary, endedAt, token: input.token };
  }).immediate();
}

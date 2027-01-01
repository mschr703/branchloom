import { stepCardAdoption, type WorkflowRunEvidence, type WorkflowRunEvidenceRow, type WorkflowStepCard } from '../shared/workflow-evidence';
import type { Workflow } from '../shared/types';
import { fitsCard } from './card-work-revision';
import type { StudioStore } from './store';
import { runDependencyQuery } from './run-dependency-query';

const MAX_ROWS = 200;

// Both a step and an input linked from outside it need a current receipt.
// A later run in a different folder must never count for the recorded step.
// Whoever sorts the card or moves it on leaves its receipt as it is. What an
// earlier version of the app adopted says nothing about the work, so every edit counts there.
const position = (columnId: string) => `(SELECT position FROM columns WHERE id=${columnId})`;
const currentReceipt = `a.item_id IS NOT NULL AND ${position('c.column_id')}>=${position('a.column_id')} AND c.completed_at IS a.completed_at
  AND CASE WHEN a.content_revision IS NULL THEN c.updated_at<=a.finished_at ELSE ${fitsCard('a')} END`;
const matchesRun = `s.state='exited' AND s.exit_code=0 AND s.ended_at<=a.finished_at
  AND (latest.id=s.id OR (
    i.source_kind='local-run' AND latest.state='exited' AND latest.exit_code=0
    AND s.worktree_path<>'' AND latest.worktree_path=s.worktree_path
    AND latest.started_at>=s.ended_at AND latest.ended_at BETWEEN latest.started_at AND a.finished_at
    AND NOT EXISTS (SELECT 1 FROM workflow_progress other WHERE other.session_id=latest.id)
    AND EXISTS (SELECT 1 FROM session_card_revisions r WHERE r.session_id=s.id
      AND r.card_id=c.id AND ${fitsCard('r')})
    AND EXISTS (SELECT 1 FROM session_card_revisions r WHERE r.session_id=latest.id
      AND r.card_id=c.id AND ${fitsCard('r')})
  ))`;
const receiptJoins = `LEFT JOIN integration_items i ON i.card_id=c.id AND i.project_id=w.project_id AND i.state='integrated'
  LEFT JOIN card_adoptions a ON a.item_id=i.id AND a.card_id=c.id
  LEFT JOIN sessions latest ON a.item_id IS NOT NULL AND latest.project_id=w.project_id AND latest.card_id=c.id
    AND latest.id=(SELECT id FROM sessions WHERE card_id=c.id ORDER BY started_at DESC, rowid DESC LIMIT 1)`;

// Only inspect the direct inputs of pending cards after a failed start. A left
// join keeps missing receipts in the count, including external whiteboard links.
// NULL is unresolved. The empty string is the neutral value for a card without inputs.
const latestInput = `SELECT CASE
    WHEN count(*)=0 THEN ''
    WHEN count(*)=count(accepted) AND max(created_at)<=failure.failed_at THEN max(accepted) END
  FROM (
    SELECT d.created_at, CASE WHEN d.split_block IS NULL AND ${currentReceipt} AND (
      (prior.state='complete' AND ${matchesRun}) OR
      (prior.card_id IS NULL AND latest.state='exited' AND latest.exit_code=0
        AND latest.ended_at BETWEEN latest.started_at AND a.finished_at)
    ) THEN a.finished_at END AS accepted
    FROM (WITH targets AS (SELECT p.card_id) ${runDependencyQuery()}) d
    LEFT JOIN cards c ON c.id=d.prerequisite_id AND c.project_id=w.project_id AND c.archived_at IS NULL
    LEFT JOIN workflow_progress prior ON prior.workflow_id=w.id AND prior.step_index=p.step_index AND prior.card_id=c.id
    ${receiptJoins}
    LEFT JOIN sessions s ON s.id=prior.session_id AND s.project_id=w.project_id AND s.card_id=c.id
  )`;

/** Reuse the same revision and receipt checks for the project and the cross-project inbox.
 * Scope the outer query by projectId or workflowId. Never add a row back to the runnable route. */
export const workflowStepRows = `SELECT w.id AS workflowId, w.project_id AS projectId, p.rowid AS position, p.card_id AS cardId, p.session_id AS sessionId, p.state,
      CASE WHEN p.state='pending' AND w.state='paused' AND failure.failed_at IS NOT NULL
        THEN (${latestInput}) END AS latestInputAt,
      CASE WHEN p.state='complete' AND ${currentReceipt} AND ${matchesRun}
      THEN a.finished_at END AS finishedAt, latest.id<>s.id AS revised
    FROM workflows w JOIN workflow_progress p ON p.workflow_id=w.id AND
      p.step_index=CASE WHEN w.state='done' THEN json_array_length(w.steps_json)-1 ELSE w.current_step END
    JOIN cards c ON c.id=p.card_id AND c.project_id=w.project_id AND c.archived_at IS NULL
    LEFT JOIN workflow_start_errors failure ON failure.workflow_id=w.id
    ${receiptJoins} AND p.state='complete'
    LEFT JOIN sessions s ON a.item_id IS NOT NULL AND s.id=p.session_id AND s.project_id=w.project_id AND s.card_id=p.card_id
    WHERE w.state IN ('running','paused','done')
      AND (EXISTS (SELECT 1 FROM workflow_progress sibling WHERE sibling.workflow_id=w.id
        AND sibling.step_index=p.step_index AND sibling.card_id<>p.card_id)
        OR (w.state='paused' AND p.state='pending' AND failure.failed_at IS NOT NULL
          AND json_array_length(w.card_ids_json)=1 AND json_extract(w.card_ids_json,'$[0]')=p.card_id))`;

/** Attach the current multi-card step or a single card's verified external inputs. The workflow
 * engine deliberately removes a card from the route after adoption. Reunite
 * its recorded result here, without putting its ID back into the runnable set.
 * A project-wide read avoids one extra history query per saved workflow. */
export function addStepCards(db: StudioStore['db'], projectId: string, workflows: Workflow[]) {
  const relevant = workflows.filter(flow => !flow.plan && !flow.adoptedAt &&
    (flow.state === 'paused' || flow.state === 'running' || flow.state === 'done'));
  if (!relevant.length) return;
  const rows = db.prepare(`SELECT * FROM (${workflowStepRows}) WHERE projectId=@projectId ORDER BY position`).all({ projectId }) as (WorkflowStepCard & { workflowId: string; finishedAt: string | null; revised: number | null; latestInputAt: string | null })[];

  const steps = new Map<string, WorkflowStepCard[]>();
  for (const { workflowId, cardId, sessionId, state, finishedAt, revised, latestInputAt } of rows) {
    const current = steps.get(workflowId) ?? [];
    // Never attribute another session's changes to the earlier step or put the
    // removed card back on the runnable route. Only the card itself was adopted.
    const receipt = finishedAt && (revised ? { revisedCardAdoptedAt: finishedAt } : { adoptedAt: finishedAt });
    current.push({ cardId, state, sessionId, ...receipt, ...(latestInputAt !== null ? { inputs: { adoptedAt: latestInputAt || null } } : {}) });
    steps.set(workflowId, current);
  }
  for (const flow of relevant) {
    const ids = new Set(flow.cardIds);
    const cards = steps.get(flow.id)?.filter(item => stepCardAdoption(item) || ids.has(item.cardId));
    if (!cards?.length || new Set(cards.map(row => row.cardId)).size !== cards.length) continue;
    if (cards.length === 1 && (!cards[0]!.inputs?.adoptedAt || flow.cardIds.length !== 1)) continue;
    if (cards.filter(item => ids.has(item.cardId)).length === ids.size) flow.stepCards = cards;
  }
}

interface Row {
  step_index: number;
  card_id: string;
  card_title: string | null;
  progress_state: WorkflowRunEvidenceRow['state'];
  linked_session_id: string | null;
  session_id: string | null;
  agent_name: string | null;
  session_state: NonNullable<WorkflowRunEvidenceRow['session']>['state'] | null;
  started_at: string | null;
  ended_at: string | null;
  exit_code: number | null;
  process_exited_at: string | null;
  process_exit_code: number | null;
}

/** Read only recorded progress. No transcript or inferred completion is returned. */
export function workflowRunEvidence(store: StudioStore, input: { projectId: string; workflowId: string }): WorkflowRunEvidence {
  if (!input || typeof input.projectId !== 'string' || !input.projectId || typeof input.workflowId !== 'string' || !input.workflowId) {
    throw new Error('Ungültige Workflow-Verlaufsabfrage.');
  }
  store.project(input.projectId);
  const workflow = store.workflow(input.workflowId);
  if (workflow.projectId !== input.projectId) throw new Error('Workflow gehört zu einem anderen Projekt.');
  const rows = store.db.prepare(`SELECT progress.step_index, progress.card_id,
      card.title AS card_title, progress.state AS progress_state,
      progress.session_id AS linked_session_id, session.id AS session_id,
      agent.name AS agent_name, session.state AS session_state,
      session.started_at, session.ended_at, session.exit_code, receipt.process_exited_at, receipt.process_exit_code
    FROM workflow_progress progress
    LEFT JOIN cards card ON card.id = progress.card_id AND card.project_id = ?
    LEFT JOIN sessions session ON session.id = progress.session_id
      AND session.project_id = ? AND session.card_id = progress.card_id
    LEFT JOIN agents agent ON agent.id = session.agent_id
    LEFT JOIN session_finalizations receipt ON receipt.session_id = session.id AND session.state = 'stopped'
    WHERE progress.workflow_id = ?
    ORDER BY progress.step_index, progress.rowid
    LIMIT ?`).all(input.projectId, input.projectId, input.workflowId, MAX_ROWS + 1) as Row[];
  return {
    projectId: input.projectId,
    workflowId: workflow.id,
    moreAvailable: rows.length > MAX_ROWS,
    rows: rows.slice(0, MAX_ROWS).map((row) => ({
      stepIndex: row.step_index,
      cardId: row.card_id,
      cardTitle: row.card_title,
      state: row.progress_state,
      session: row.session_id && row.session_state && row.started_at ? {
        id: row.session_id,
        agentName: row.agent_name ?? 'Entfernter Agent',
        state: row.session_state,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        exitCode: row.process_exited_at ? row.process_exit_code : row.exit_code,
        ...(row.session_state === 'stopped' && { stopConfirmed: !!row.process_exited_at }),
      } : null,
      missingSession: row.linked_session_id !== null && row.session_id === null,
    })),
  };
}

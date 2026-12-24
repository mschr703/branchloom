import type { QueueActivationSummary, QueueResultItem, QueueResultStatus, QueueResults } from '../shared/queue-results';
import type { CardQaPageCheck, CardQaReport, SessionState } from '../shared/types';
import type { IntegrationState } from '../shared/integration-queue';
import type { IntegrationTestState } from '../shared/integration-evidence';
import type { StudioStore } from './store';
import { openQueueHolds, returnedQueueRuns } from './queue-holds';
import { plannedWorkflows } from './usage-limit-route';

const STATUS_SQL = `CASE
  WHEN skip.workflow_id IS NOT NULL THEN 'skipped'
  WHEN hold.workflow_id IS NOT NULL THEN 'needs-attention'
  WHEN w.state = 'done' AND w.current_step >= json_array_length(w.steps_json) THEN 'done'
  WHEN w.state = 'running' THEN 'running'
  WHEN w.state = 'draft' OR w.id IN (${plannedWorkflows}) OR w.id IN (${returnedQueueRuns}) THEN 'pending'
  ELSE 'needs-attention' END`;

const BESIDE = `LEFT JOIN queue_run_skips skip ON skip.workflow_id = w.id LEFT JOIN (${openQueueHolds}) hold ON hold.workflow_id = w.id`;

function emptyCounts(): QueueResults['counts'] {
  return { done: 0, 'needs-attention': 0, running: 0, skipped: 0, pending: 0 };
}

function resultItems(store: StudioStore, projectId: string, activationId: string | null): QueueResultItem[] {
  const rows = store.db.prepare(`SELECT q.card_id AS card_id, q.workflow_id AS workflow_id, q.activation_id AS activation_id, c.title AS card_title,
    w.name AS workflow_name, w.updated_at AS updated_at, ${STATUS_SQL} AS status, hold.reason AS hold
    FROM queue_runs q JOIN workflows w ON w.id = q.workflow_id JOIN cards c ON c.id = q.card_id
    ${BESIDE}
    WHERE q.project_id = ? ${activationId === null ? '' : 'AND q.activation_id = ?'}
    ORDER BY w.created_at DESC, w.id DESC LIMIT 100`).all(...(activationId === null ? [projectId] : [projectId, activationId])) as Array<{
      card_id: string; workflow_id: string; activation_id: string | null; card_title: string; workflow_name: string; updated_at: string; status: QueueResultStatus; hold: string | null;
    }>;
  const latestSession = store.db.prepare(`SELECT s.id, s.state, s.exit_code FROM session_usage_origins o
    JOIN sessions s ON s.id = o.session_id WHERE o.workflow_id = ? AND s.card_id = ?
    ORDER BY s.started_at DESC, s.id DESC LIMIT 1`);
  const integrationItem = store.db.prepare(`SELECT id, state, source_head, target_head, card_fingerprint, target_branch, integrated_head, approval_mode, review_mode
    FROM integration_items WHERE project_id = ? AND card_id = ?`);
  const savedReview = store.db.prepare(`SELECT source_head, target_head, card_fingerprint, reviewed_at
    FROM integration_reviews WHERE item_id = ?`);
  const savedAgentReview = store.db.prepare(`SELECT r.session_id, a.name AS agent_name, e.configured_model,
    r.source_head, r.target_head, r.reviewed_at FROM queue_agent_reviews r
    JOIN agents a ON a.id = r.reviewer_agent_id
    LEFT JOIN session_run_evidence e ON e.session_id = r.session_id
    WHERE r.project_id = ? AND r.card_id = ? AND r.workflow_id = ? AND r.activation_id = ?
    ORDER BY r.reviewed_at DESC LIMIT 1`);
  const latestTest = store.db.prepare(`SELECT id, state, script_name, source_head, target_head, ended_at, queue_activation_id
    FROM integration_test_runs WHERE item_id = ? ORDER BY id DESC LIMIT 1`);
  const latestQa = store.db.prepare(`SELECT id, status, ended_at, viewport_width, viewport_height, page_check
    FROM card_qa_reports WHERE project_id = ? AND card_id = ? ORDER BY rowid DESC LIMIT 1`);
  const autoQaReceipt = store.db.prepare(`SELECT id, activation_id, report_id, test_id, source_head, checked_at
    FROM queue_auto_qa_receipts WHERE project_id = ? AND card_id = ? AND workflow_id = ?
    ORDER BY rowid DESC LIMIT 1`);
  const queueRouteApprovals = store.db.prepare(`SELECT step_index, approved_at, queue_activation_id
    FROM workflow_step_approvals WHERE workflow_id = ? AND approval_source = 'queue'
    ORDER BY step_index`);
  return rows.map((row) => {
    const session = latestSession.get(row.workflow_id, row.card_id) as { id: string; state: SessionState; exit_code: number | null } | undefined;
    const integration = integrationItem.get(projectId, row.card_id) as { id: number; state: IntegrationState;
      source_head: string; target_head: string; card_fingerprint: string; target_branch: string; integrated_head: string | null;
      approval_mode: 'manual' | 'automatic' | null; review_mode: 'human' | 'queue-unattended' | null } | undefined;
    const review = integration ? savedReview.get(integration.id) as { source_head: string; target_head: string;
      card_fingerprint: string; reviewed_at: string } | undefined : undefined;
    const agentReview = row.activation_id ? savedAgentReview.get(projectId, row.card_id, row.workflow_id, row.activation_id) as {
      session_id: string; agent_name: string; configured_model: string | null; source_head: string;
      target_head: string; reviewed_at: string;
    } | undefined : undefined;
    const test = integration ? latestTest.get(integration.id) as { id: number; state: IntegrationTestState;
      script_name: string; source_head: string; target_head: string; ended_at: string | null;
      queue_activation_id: string | null } | undefined : undefined;
    const qa = latestQa.get(projectId, row.card_id) as { id: string; status: CardQaReport['status'];
      ended_at: string; viewport_width: number; viewport_height: number; page_check: CardQaPageCheck } | undefined;
    const autoQa = autoQaReceipt.get(projectId, row.card_id, row.workflow_id) as { id: string;
      activation_id: string; report_id: string; test_id: number; source_head: string; checked_at: string } | undefined;
    const routeApprovals = (queueRouteApprovals.all(row.workflow_id) as Array<{
      step_index: number; approved_at: string; queue_activation_id: string | null }>).filter(
      (approval) => approval.queue_activation_id === row.activation_id);
    return { cardId: row.card_id, cardTitle: row.card_title, workflowId: row.workflow_id, workflowName: row.workflow_name,
      activationId: row.activation_id, status: row.status, ...(row.hold && row.status === 'needs-attention' && { hold: row.hold }), updatedAt: row.updated_at,
      lastSession: session ? { id: session.id, state: session.state, exitCode: session.exit_code } : null,
      ...(routeApprovals.length ? { routeApprovals: routeApprovals.map((approval) => ({
        stepIndex: approval.step_index, approvedAt: approval.approved_at,
        activationId: approval.queue_activation_id! })) } : {}),
      integration: integration ? { id: integration.id, state: integration.state, sourceHead: integration.source_head,
        targetBranch: integration.target_branch, integratedHead: integration.integrated_head,
        approvalMode: integration.approval_mode,
        ...(integration.review_mode === 'queue-unattended' ? { reviewMode: integration.review_mode } : {}) } : null,
      test: test ? { id: test.id, state: test.state, scriptName: test.script_name, sourceHead: test.source_head,
        targetHead: test.target_head, endedAt: test.ended_at, queueActivationId: test.queue_activation_id } : null,
      review: review ? { sourceHead: review.source_head, targetHead: review.target_head, reviewedAt: review.reviewed_at,
        matchesSavedIntegration: review.source_head === integration?.source_head
          && review.target_head === integration.target_head && review.card_fingerprint === integration.card_fingerprint } : null,
      agentReview: agentReview ? { sessionId: agentReview.session_id, agentName: agentReview.agent_name,
        model: agentReview.configured_model, sourceHead: agentReview.source_head, targetHead: agentReview.target_head,
        reviewedAt: agentReview.reviewed_at, matchesSavedIntegration: agentReview.source_head === integration?.source_head
          && agentReview.target_head === integration.target_head } : null,
      qa: qa ? { id: qa.id, status: qa.status, endedAt: qa.ended_at, viewportWidth: qa.viewport_width,
        viewportHeight: qa.viewport_height, pageCheck: qa.page_check } : null,
      autoQa: autoQa ? { id: autoQa.id, activationId: autoQa.activation_id, reportId: autoQa.report_id,
        testId: autoQa.test_id, sourceHead: autoQa.source_head, checkedAt: autoQa.checked_at } : null };
  });
}

/** Read-only history and latest activation slice; evidence is stored history, not a fresh Git or test check. */
export function queueResults(store: StudioStore, projectId: string): QueueResults {
  store.project(projectId);
  const counts = emptyCounts();
  const grouped = store.db.prepare(`SELECT ${STATUS_SQL} AS status, COUNT(*) AS count
    FROM queue_runs q JOIN workflows w ON w.id = q.workflow_id
    ${BESIDE}
    WHERE q.project_id = ? GROUP BY status`).all(projectId) as Array<{ status: QueueResultStatus; count: number }>;
  for (const row of grouped) counts[row.status] = row.count;
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const items = resultItems(store, projectId, null);

  const activation = store.db.prepare(`SELECT id, started_at, ended_at, end_state, end_reason,
    run_until, continue_blocked FROM queue_activations WHERE project_id = ? ORDER BY rowid DESC LIMIT 1`)
    .get(projectId) as {
      id: string; started_at: string; ended_at: string | null; end_state: 'paused' | 'off' | null;
      end_reason: string | null; run_until: string | null; continue_blocked: number;
    } | undefined;
  let latestActivation: QueueActivationSummary | null = null;
  let latestItems: QueueResultItem[] = [];
  if (activation) {
    const activationCounts = emptyCounts();
    const activationGroups = store.db.prepare(`SELECT ${STATUS_SQL} AS status, COUNT(*) AS count
      FROM queue_runs q JOIN workflows w ON w.id = q.workflow_id
      ${BESIDE}
      WHERE q.project_id = ? AND q.activation_id = ? GROUP BY status`)
      .all(projectId, activation.id) as Array<{ status: QueueResultStatus; count: number }>;
    for (const row of activationGroups) activationCounts[row.status] = row.count;
    latestActivation = {
      id: activation.id, startedAt: activation.started_at, endedAt: activation.ended_at,
      endState: activation.end_state, endReason: activation.end_reason,
      runUntil: activation.run_until, continueBlocked: activation.continue_blocked === 1,
      counts: activationCounts,
      total: Object.values(activationCounts).reduce((sum, count) => sum + count, 0),
    };
    latestItems = resultItems(store, projectId, activation.id);
  }
  return { projectId, total, truncated: total > items.length, counts, items, latestActivation,
    latestItems, latestTruncated: (latestActivation?.total ?? 0) > latestItems.length };
}

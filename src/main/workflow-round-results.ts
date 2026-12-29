import { PLAN_LIMITS } from '../shared/workflow-plan';
import { MAX_ROUND_STARTS } from '../shared/workflow-round';
import type { RoundAttemptResult, RoundResultRequest, RoundTaskResult, WorkflowRoundResults } from '../shared/workflow-round-results';
import type { IntegrationState } from '../shared/integration-queue';
import type { SessionState } from '../shared/types';
import { HANDOFF_LIMIT, handoffFields } from '../shared/run-handoff';
import { agentQuestions } from './agent-questions';
import { cardFingerprint } from './integration-queue';
import { safeReportText } from './local-session-report';
import { lastResultTrial } from './result-trial';
import { runSourceLost } from './run-source-access';
import { managerDecisionStale } from './manager-run-decisions';
import { savedRoundLimits } from './workflow-round-ledger';
import { openRoundQuestion } from './workflow-plan-inputs';
import { basisSessionBlocker } from './worktree-basis-receipts';
import { localProject } from './worktree-basis';
import type { StudioStore } from './store';

const unavailable = 'Die Arbeitsrunde gehört nicht zu diesem lokalen Ablauf.';

type Activation = Omit<WorkflowRoundResults, 'projectId' | 'runId' | 'tasks'>;
const reasons: Activation['reason'][] = ['complete', 'blocked', 'stopped', 'expired', 'budget', 'offline', 'restart', 'changed'];

type Member = {
  workflowId: string; cardId: string; stepCount: number; hasWorktree: number;
  lastSession: string | null; lastState: SessionState | null;
};

type Attempt = {
  workflowId: string; stepIndex: number; startedAt: string; approved: number;
  attached: number; completed: number | null; sessionId: string | null;
  state: SessionState | null; interrupted: string | null; exitCode: number | null;
};

function result(row: Attempt): RoundAttemptResult {
  const { stepIndex, startedAt, approved, sessionId } = row;
  const outcome = !row.attached ? 'unattached' : !sessionId ? 'missing'
    : row.interrupted ? 'interrupted' : row.state === 'running' ? 'running'
    : row.state === 'stopped' ? 'stopped'
    : row.state !== 'exited' || row.exitCode !== 0 ? 'failed'
    : row.completed === 1 ? 'completed' : 'incomplete';
  return { stepIndex, startedAt, approved: !!approved, sessionId, outcome };
}

/** A retry can replace workflow_progress without changing the historical attempt.
 * Check today's actual progress independently, including steps from earlier rounds.
 * A route that ended because its result was adopted misses none of its later steps. */
function currentIssue(store: StudioStore, member: Member): RoundTaskResult['currentIssue'] {
  if (member.lastState === 'running') return 'active';
  const progress = store.db.prepare(`SELECT p.state AS progress, s.id, s.state, s.interrupted_at, s.exit_code,
      r.content_revision = c.content_revision AS current, s.worktree_path IS NULL OR
        (tree.path = s.worktree_path AND tree.created_at <= s.started_at) AS checkout
    FROM workflows w JOIN json_each(w.steps_json) step JOIN cards c ON c.id=? AND c.project_id=w.project_id
    LEFT JOIN workflow_progress p ON p.workflow_id=w.id AND p.step_index=step.key AND p.card_id=c.id
    LEFT JOIN session_usage_origins o ON o.session_id=p.session_id AND o.workflow_id=p.workflow_id AND o.origin='workflow'
    LEFT JOIN sessions s ON s.id=o.session_id AND s.project_id=c.project_id AND s.card_id=c.id
      AND s.agent_id=json_extract(step.value, '$.agentId')
    LEFT JOIN session_card_revisions r ON r.session_id=s.id AND r.card_id=c.id
    LEFT JOIN card_worktrees tree ON tree.card_id=c.id AND tree.project_id=c.project_id
    WHERE w.id=? AND (p.session_id IS NOT NULL OR
      (w.state='done' AND json_extract(step.value, '$.agentId') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM workflow_adoptions WHERE workflow_id=w.id))) ORDER BY step.key DESC`)
    .all(member.cardId, member.workflowId) as Array<{
      id: string | null; progress: string; state: SessionState | null; interrupted_at: string | null;
      exit_code: number | null; current: number | null; checkout: number | null;
    }>;
  for (const step of progress) {
    if (!step.id || step.state === 'running') return 'missing';
    if (step.interrupted_at) return 'interrupted';
    if (basisSessionBlocker(store, step.id)) return 'basis';
    if (managerDecisionStale(store, step.id)) return 'changed';
    if (openRoundQuestion(store, step.id)) return 'question';
    if (step.progress === 'complete' && (step.state !== 'exited' || step.exit_code !== 0)) return 'missing';
    if (!step.current || !step.checkout || (step === progress[0] && member.lastSession !== step.id)) return 'changed';
  }
  return null;
}

/** Never call integrationQueue or integrationEvidence here. Both can reconcile stale
 * processes. Only describe the saved local card snapshot, never attest today's Git HEAD. */
export function savedIntegration(store: StudioStore, projectId: string, cardId: string): RoundTaskResult['savedIntegration'] {
  // Renaming the configured script or starting another test cannot clear a known failure.
  const saved = store.db.prepare(`SELECT i.state, i.card_fingerprint, r.item_id IS NOT NULL AS reviewed,
      config.script_name IS NOT NULL AS configured, t.state AS test, t.exit_code,
      (SELECT u.state <> 'passed' OR u.exit_code IS NOT 0 FROM integration_test_runs u
        WHERE u.item_id=i.id AND u.card_id=i.card_id AND u.source_head=i.source_head AND u.target_head=i.target_head
          AND u.card_fingerprint=i.card_fingerprint AND u.transfer_id IS NULL AND u.manifest_sha256 IS NULL
          AND u.state IN ('passed','failed','interrupted') ORDER BY u.id DESC LIMIT 1) AS failed
    FROM integration_items i
    LEFT JOIN integration_reviews r ON r.item_id=i.id AND r.card_id=i.card_id AND r.source_head=i.source_head
      AND r.target_head=i.target_head AND r.card_fingerprint=i.card_fingerprint AND r.transfer_id IS NULL AND r.manifest_sha256 IS NULL
    LEFT JOIN integration_test_config config ON config.project_id=i.project_id
    LEFT JOIN integration_test_runs t ON t.id=(SELECT max(id) FROM integration_test_runs WHERE item_id=i.id)
      AND t.card_id=i.card_id AND t.source_head=i.source_head AND t.target_head=i.target_head AND t.card_fingerprint=i.card_fingerprint
      AND t.transfer_id IS NULL AND t.manifest_sha256 IS NULL AND t.script_name=config.script_name
    WHERE i.project_id=? AND i.card_id=? AND i.source_kind='local-run' AND i.transfer_id IS NULL AND i.manifest_sha256 IS NULL`)
    .get(projectId, cardId) as { state: IntegrationState; card_fingerprint: string; reviewed: number;
      configured: number; test: string | null; exit_code: number | null; failed: number | null } | undefined;
  if (!saved) return null;
  if (saved.card_fingerprint !== cardFingerprint(store, cardId)) return 'stale';
  if (saved.state !== 'integrated' && saved.failed) return 'testFailed';
  if (saved.state !== 'ready') return saved.state;
  if (!saved.reviewed) return 'review';
  if (saved.configured && (saved.test !== 'passed' || saved.exit_code !== 0)) return 'test';
  return 'ready';
}

/** A trial is scoped to project cards, never evidence that a specific launch produced the tested bytes. */
function lastTrial(store: StudioStore, projectId: string, members: Member[]): WorkflowRoundResults['trial'] {
  try {
    const trial = lastResultTrial(store, projectId);
    if (!trial || !/^(?:[\da-f]{40}|[\da-f]{64})$/.test(trial.resultHead)
      || new Date(trial.testedAt).toISOString() !== trial.testedAt || !trial.cards.length
      || trial.cards.some(card => !members.some(row => row.cardId === card.cardId))) return;
    return { resultHead: trial.resultHead, testedAt: trial.testedAt, cardIds: trial.cards.map(card => card.cardId) };
  } catch { /* Missing or no longer attributable. Keep the rest of the report readable. */ }
}

/** Only explicit, self-contained labels in an unedited handoff. Never infer an
 * assumption from an open item, the original task or terminal output. */
function statedAssumptions(raw: string): string[] {
  try {
    const notes = JSON.parse(raw);
    const found = new Set<string>();
    for (const field of handoffFields) {
      const body = notes?.[field];
      if (typeof body !== 'string' || !body || body.length > HANDOFF_LIMIT ||
        body.includes('```') || body.includes('~~~') || safeReportText(body) !== body) continue;
      for (const line of body.split('\n')) {
        const value = /^(?:[-*] )?(?:Annahme|Assumption|Hypothèse|假设|Допущение|Предположение)\s*[:：]\s*(\S.*)$/iu.exec(line.trim())?.[1];
        if (value && !value.endsWith('…')) found.add(value);
      }
    }
    return [...found];
  } catch { return []; }
}

/** Attempts already passed the project, workflow, step, card and session checks below.
 * The inbox is bounded, so count and display older questions independently of it. */
function roundNotes(store: StudioStore, projectId: string, attempts: RoundAttemptResult[]): number {
  const sessions = JSON.stringify(attempts.flatMap(item => item.sessionId ? [item.sessionId] : []));
  const questions = store.db.prepare(`SELECT q.session_id, q.id, q.question, q.answer_id IS NOT NULL AS answered
    FROM agent_questions q JOIN sessions s ON s.id=q.session_id AND s.card_id=q.card_id
    WHERE s.project_id=? AND q.project_id=s.project_id AND q.session_id IN (SELECT value FROM json_each(?))
      AND (q.answer_id IS NULL OR q.delivery <> 'delivered') ORDER BY q.asked_at, q.id`)
    .all(projectId, sessions) as { session_id: string; id: string; question: string; answered: number }[];
  const inbox = new Set(questions.length ? agentQuestions(store, projectId).map(item => item.id) : []);
  const handoffs = store.db.prepare(`SELECT session_id, notes_json FROM run_handoffs
    WHERE edited_at IS NULL AND session_id IN (SELECT value FROM json_each(?))`)
    .all(sessions) as { session_id: string; notes_json: string }[];
  for (const attempt of attempts) {
    if (!attempt.sessionId) continue;
    const open = questions.filter(q => q.session_id === attempt.sessionId);
    const notes = handoffs.find(row => row.session_id === attempt.sessionId);
    if ((!open.length && !notes) || runSourceLost(store.db, attempt.sessionId, false)) continue;
    if (open.length) attempt.questions = open.map(({ id, question, answered }) => ({
      id, text: safeReportText(question) === question ? question : null, inbox: inbox.has(id), answered: !!answered,
    }));
    const assumptions = notes && statedAssumptions(notes.notes_json);
    if (assumptions?.length) attempt.assumptions = assumptions;
  }
  return questions.length;
}

/** One closed activation at a time, independent of the project's latest round
 * and the recent-session limit. No profiles, paths, prompts, launch tokens or logs. */
export function workflowRoundResults(store: StudioStore, input: RoundResultRequest): WorkflowRoundResults | null {
  if (!input || ![input.projectId, input.runId, ...(input.activationId === undefined ? [] : [input.activationId])]
    .every(value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value))) throw Error(unavailable);
  const { projectId, runId, activationId } = input;
  const db = store.db;
  return db.transaction(() => {
    if (!localProject(store, projectId)) throw Error(unavailable);
    const members = db.prepare(`SELECT w.id AS workflowId, m.card_id AS cardId, json_array_length(w.steps_json) AS stepCount,
        tree.card_id IS NOT NULL AS hasWorktree, s.id AS lastSession, s.state AS lastState
      FROM workflow_plan_members m JOIN workflows w ON w.id=m.workflow_id AND w.project_id=?
        AND json_array_length(w.card_ids_json)=1 AND json_extract(w.card_ids_json,'$[0]')=m.card_id
      JOIN cards c ON c.id=m.card_id AND c.project_id=w.project_id
      LEFT JOIN card_worktrees tree ON tree.project_id=w.project_id AND tree.card_id=m.card_id
      LEFT JOIN sessions s ON s.id=(SELECT id FROM sessions WHERE card_id=c.id AND project_id=c.project_id
        ORDER BY started_at DESC, rowid DESC LIMIT 1)
      WHERE m.run_id=? ORDER BY m.rowid LIMIT ?`).all(projectId, runId, PLAN_LIMITS.tasks + 1) as Member[];
    if (!members.length || members.length > PLAN_LIMITS.tasks
      || members.some(row => row.stepCount < 1 || row.stepCount > PLAN_LIMITS.steps)
      || members.length !== db.prepare('SELECT count(*) FROM workflow_plan_members WHERE run_id=?').pluck().get(runId))
      throw Error(unavailable);
    const record = db.prepare(`SELECT a.id, a.started_at AS startedAt, a.ended_at AS endedAt, a.reason, a.limits_json,
        (SELECT id FROM workflow_rounds WHERE project_id=a.project_id AND run_id=a.run_id AND ended_at IS NOT NULL
          AND rowid<a.rowid ORDER BY rowid DESC LIMIT 1) AS olderId,
        (SELECT id FROM workflow_rounds WHERE project_id=a.project_id AND run_id=a.run_id AND ended_at IS NOT NULL
          AND rowid>a.rowid ORDER BY rowid LIMIT 1) AS newerId
      FROM workflow_rounds a WHERE a.project_id=? AND a.run_id=? AND a.ended_at IS NOT NULL
      AND (? IS NULL OR a.id=?) ORDER BY a.rowid DESC LIMIT 1`)
      .get(projectId, runId, activationId ?? null, activationId ?? null) as (Activation & { limits_json: string }) | undefined;
    if (!record) {
      if (activationId) throw Error(unavailable);
      return null;
    }
    const { limits_json, ...round } = record;
    if (!reasons.includes(round.reason) || !Number.isFinite(Date.parse(round.startedAt)) ||
      !Number.isFinite(Date.parse(round.endedAt))) throw Error(unavailable);
    const rows = db.prepare(`SELECT a.workflow_id AS workflowId, a.step_index AS stepIndex,
        a.started_at AS startedAt, a.approved, a.session_id IS NOT NULL AS attached, a.completed,
        s.id AS sessionId, s.state, s.interrupted_at AS interrupted, s.exit_code AS exitCode
      FROM workflow_round_attempts a
      LEFT JOIN workflow_plan_members m ON m.workflow_id=a.workflow_id AND m.run_id=?
      LEFT JOIN workflows w ON w.id=m.workflow_id
      LEFT JOIN session_usage_origins o ON o.session_id=a.session_id AND o.workflow_id=m.workflow_id AND o.origin='workflow'
      LEFT JOIN sessions s ON s.id=o.session_id AND s.project_id=? AND s.card_id=m.card_id
        AND s.agent_id=json_extract(w.steps_json, '$[' || a.step_index || '].agentId')
        AND NOT EXISTS (SELECT 1 FROM workflow_progress p WHERE p.session_id=s.id AND
          (p.workflow_id<>m.workflow_id OR p.card_id<>m.card_id OR p.step_index<>a.step_index))
      WHERE a.activation_id=? ORDER BY a.rowid LIMIT ?`).all(runId, projectId, round.id, MAX_ROUND_STARTS + 1) as Attempt[];
    if (rows.length > MAX_ROUND_STARTS || rows.some(row => !members.some(task => task.workflowId === row.workflowId
      && Number.isSafeInteger(row.stepIndex) && row.stepIndex >= 0 && row.stepIndex < task.stepCount))) throw Error(unavailable);
    const tasks = members.map((member): RoundTaskResult => {
      const issue = currentIssue(store, member);
      const saved = savedIntegration(store, projectId, member.cardId);
      return {
        workflowId: member.workflowId, cardId: member.cardId,
        attempts: rows.filter(row => row.workflowId === member.workflowId).map(result),
        currentIssue: issue, hasWorktree: !!member.hasWorktree,
        savedIntegration: issue === 'changed' && saved && ['ready', 'review', 'test'].includes(saved) ? 'stale' : saved,
      };
    });
    const limits = savedRoundLimits(limits_json);
    const trial = lastTrial(store, projectId, members);
    const unanswered = roundNotes(store, projectId, tasks.flatMap(task => task.attempts));
    return { projectId, runId, ...round, tasks, unanswered, ...(limits && { limits }), ...(trial && { trial }) };
  })();
}

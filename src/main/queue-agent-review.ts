import { queueWorkflowIds } from '../shared/queue-cards';
import { basisSessionBlocker, basisWorkflowBlocker } from './worktree-basis-receipts';
import { spawnSync } from 'node:child_process';
import type Database from 'better-sqlite3';
import type { Session, Workflow, WorktreeReview } from '../shared/types';
import type { StudioStore } from './store';
import { reviewCardWorktree } from './git-worktree';
import { REVIEW_PASS_MARKER } from './run-markers';
import { sessionRunEvidence } from './session-evidence';

export { REVIEW_PASS_MARKER };

/** Give the reviewer the exact, bounded committed diff. A read-only Codex run
 * must not depend on shell approvals to discover what it is reviewing. */
export function queueReviewDiff(review: WorktreeReview): string {
  if (!review.canFastForward || review.sourceStatus.length || review.targetStatus.length)
    throw new Error('Independent review needs a clean, fast-forward card worktree.');
  const result = spawnSync('git', ['--no-pager', 'diff', '--no-ext-diff', '--no-textconv',
    '--full-index', '--no-color', `${review.targetHead}..${review.sourceHead}`, '--'], {
    cwd: review.path, encoding: 'utf8', windowsHide: true, timeout: 30_000,
    maxBuffer: 96 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (result.error || result.status !== 0 || !result.stdout?.trim())
    throw new Error('Independent review could not read the committed Git diff.');
  const diff = result.stdout.trimEnd();
  if (diff.length > 18_000 || /^Binary files |^GIT binary patch/m.test(diff))
    throw new Error('Committed diff is too large or binary for the bounded independent review. Review it manually.');
  const commits = spawnSync('git', ['--no-pager', 'log', '--no-show-signature',
    '--format=commit %H%nAuthor: %an <%ae>%nSubject: %s', '--name-status',
    `${review.targetHead}..${review.sourceHead}`, '--'], {
    cwd: review.path, encoding: 'utf8', windowsHide: true, timeout: 30_000,
    maxBuffer: 32 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  if (commits.error || commits.status !== 0 || !commits.stdout?.trim() || commits.stdout.length > 4_000)
    throw new Error('Independent review could not read bounded commit metadata. Review it manually.');
  return `Commit records:\n${commits.stdout.trimEnd()}\n\nCommitted diff:\n${diff}`;
}

export function installQueueAgentReview(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS queue_review_launches (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    source_head TEXT NOT NULL, target_head TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS queue_agent_reviews (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    activation_id TEXT NOT NULL REFERENCES queue_activations(id) ON DELETE CASCADE,
    reviewer_agent_id TEXT NOT NULL REFERENCES agents(id),
    source_head TEXT NOT NULL, target_head TEXT NOT NULL,
    reviewed_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_queue_agent_reviews_card ON queue_agent_reviews(project_id, card_id, reviewed_at);`);
}

export function recordQueueReviewLaunch(store: StudioStore, input: {
  sessionId: string; sourceHead: string; targetHead: string;
}): void {
  store.db.prepare('INSERT INTO queue_review_launches (session_id, source_head, target_head) VALUES (?, ?, ?)')
    .run(input.sessionId, input.sourceHead, input.targetHead);
}

/** A review verdict is only recorded for a distinct, read-only process on the card's exact Git revision. */
export function recordQueueAgentReview(store: StudioStore, input: {
  session: Session; workflow: Workflow; stepIndex: number; finalOutput: string;
}): boolean {
  const { session, workflow, stepIndex, finalOutput } = input;
  if (basisSessionBlocker(store, session.id) || basisWorkflowBlocker(store, workflow.id)) return false;
  const step = workflow.steps[stepIndex];
  if (!step?.qualityReview || stepIndex !== workflow.steps.length - 1 || !step.agentId || step.agentId !== session.agentId
    || !step.useWorktree || step.parallel || session.state !== 'exited' || session.exitCode !== 0
    || !workflow.steps.slice(0, stepIndex).some((item) => item.agentId && item.agentId !== step.agentId)
    || workflow.steps.slice(0, stepIndex).some((item) => item.agentId === step.agentId)) return false;
  const lines = finalOutput.replace(/\r/g, '').trimEnd().split('\n').map((line) => line.trim());
  if (lines.at(-2) !== REVIEW_PASS_MARKER) return false;
  const evidence = sessionRunEvidence(store, { projectId: session.projectId, sessionId: session.id });
  const launch = evidence.launch?.git;
  const result = evidence.gitResult?.git;
  const source = reviewCardWorktree(store, session.cardId);
  const reviewedDiff = store.db.prepare('SELECT source_head AS sourceHead, target_head AS targetHead FROM queue_review_launches WHERE session_id = ?')
    .get(session.id) as { sourceHead: string; targetHead: string } | undefined;
  if (!launch || !result || !source || launch.scope !== 'card-worktree' || result.scope !== 'card-worktree'
    || launch.dirty !== false || result.dirty !== false || !launch.head || launch.head !== result.head
    || !reviewedDiff || reviewedDiff.sourceHead !== launch.head || reviewedDiff.targetHead !== source.targetHead
    || result.head !== source.sourceHead || session.worktreePath !== source.path
    || !source.canFastForward || source.sourceStatus.length || source.targetStatus.length) return false;
  const queue = store.projectQueue(session.projectId);
  // The same read-only stage may be used in a manually started workflow. It
  // completes there, but only a live queue claim may create an auto-merge receipt.
  if (queue.state !== 'running' || !queueWorkflowIds(queue).includes(workflow.id)) return true;
  const activation = store.db.prepare(`SELECT a.id FROM queue_activations a
    JOIN queue_runs q ON q.activation_id = a.id
    WHERE a.project_id = ? AND a.ended_at IS NULL AND q.workflow_id = ? AND q.card_id = ?`)
    .get(session.projectId, workflow.id, session.cardId) as { id: string } | undefined;
  if (!activation) return false;
  store.db.prepare(`INSERT INTO queue_agent_reviews (session_id, project_id, card_id, workflow_id, activation_id,
    reviewer_agent_id, source_head, target_head, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(session.id, session.projectId, session.cardId, workflow.id, activation.id,
      session.agentId, source.sourceHead, source.targetHead, new Date().toISOString());
  return true;
}

/** Fail closed after a new start, a new commit, a moved target or a replaced workflow result. */
export function queueAgentReviewMatches(store: StudioStore, input: {
  projectId: string; cardId: string; workflowId: string; activationId: string; sourceHead: string; targetHead: string;
}): boolean {
  const workflow = store.workflow(input.workflowId);
  const stepIndex = workflow.steps.length - 1;
  const step = workflow.steps[stepIndex];
  if (!step?.qualityReview || !step.agentId || basisWorkflowBlocker(store, workflow.id)) return false;
  const progress = store.workflowProgress(workflow.id, stepIndex).find((row) => row.cardId === input.cardId);
  if (progress?.state !== 'complete' || !progress.sessionId) return false;
  const receipt = store.db.prepare(`SELECT reviewer_agent_id AS reviewerAgentId, source_head AS sourceHead,
    target_head AS targetHead FROM queue_agent_reviews
    WHERE session_id = ? AND project_id = ? AND card_id = ? AND workflow_id = ? AND activation_id = ?`)
    .get(progress.sessionId, input.projectId, input.cardId, input.workflowId, input.activationId) as {
      reviewerAgentId: string; sourceHead: string; targetHead: string;
    } | undefined;
  return receipt?.reviewerAgentId === step.agentId && receipt.sourceHead === input.sourceHead
    && receipt.targetHead === input.targetHead;
}

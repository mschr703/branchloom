import { queueWorkflowIds } from '../shared/queue-cards';
import { basisSessionBlocker, basisWorkflowBlocker } from './worktree-basis-receipts';
import { spawnSync } from 'node:child_process';
import type Database from 'better-sqlite3';
import type { Session, Workflow, WorktreeReview } from '../shared/types';
import type { StudioStore } from './store';
import type { ReworkPoints } from '../shared/design-review';
import type { RefusedReview } from '../shared/review-refusal';
import type { AgentReviewAnswer } from '../shared/integration-evidence';
import type { SessionReview } from '../shared/session-review';
import type { WorkflowStepCard } from '../shared/workflow-evidence';
import { requireAnswer } from './git-defaults';
import { reviewCardWorktree } from './git-worktree';
import { clip } from './memory-passage';
import { phaseRules } from './phase-rules';
import { DONE_MARKER, REVIEW_PASS_MARKER } from './run-markers';
import { changedFiles, fileName } from './review-context';
import { redactSensitiveText } from './sensitive-content';
import { sessionRunEvidence } from './session-evidence';

export { REVIEW_PASS_MARKER };

/** About 30,000 tokens. The order of a review goes over standard input, so a command line sets no limit here. */
const MAX_DIFF = 100_000;
/** Holds the names of all files such a diff can have. */
const MAX_COMMITS = 40_000;
const MAX_READ = 32 * 1024 * 1024;
const MAX_REFUSAL = 8_000;
/** What the next review reads of it. */
const MAX_EARLIER = 4_000;

/** The work of a card since it left the project at `base`. */
type CardWork = Pick<WorktreeReview, 'path' | 'sourceHead' | 'targetHead'> & { base: string };

/** Nobody looks at the joined result before the queue adopts it, so there a review has to be about exactly what goes in. */
const adoptsUnseen = (store: StudioStore, workflow: Workflow) => {
  const queue = store.projectQueue(workflow.projectId);
  return queue.autoIntegrateUnreviewed && queueWorkflowIds(queue).includes(workflow.id);
};

/** Cards work side by side, so the project may have moved on since this one began. Both are joined and tested later, with a person. */
const canReview = (store: StudioStore, workflow: Workflow, review: WorktreeReview): boolean => !review.sourceStatus.length && (review.canFastForward
  || !adoptsUnseen(store, workflow) && review.ahead > 0 && review.blockers.every(reason => reason.startsWith('Branches sind auseinander')));

/** What the review of this card reads. Against a project that moved on, the work of other cards would look deleted. */
export function workToReview(store: StudioStore, workflow: Workflow, cardId: string): CardWork {
  const review = reviewCardWorktree(store, cardId);
  if (!review || !canReview(store, workflow, review)) throw new Error('Independent review needs a clean card worktree with a new fast-forward commit.');
  const { path, sourceHead, targetHead } = review;
  if (review.canFastForward) return { path, sourceHead, targetHead, base: targetHead };
  const found = spawnSync('git', ['merge-base', targetHead, sourceHead], { cwd: path, encoding: 'utf8', windowsHide: true, timeout: 30_000 }), base = found.stdout?.trim();
  requireAnswer(found.error);
  if (!base) throw new Error('Independent review could not read the committed Git diff.');
  return { path, sourceHead, targetHead, base };
}

function reviewGit(work: CardWork, ...args: string[]) {
  const result = spawnSync('git', ['--no-pager', '-c', 'core.quotePath=false', ...args, `${work.base}..${work.sourceHead}`, '--'], {
    cwd: work.path, encoding: 'utf8', windowsHide: true, timeout: 30_000,
    maxBuffer: MAX_READ, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  requireAnswer(result.error);
  return result;
}

/** A picture, the short text Git LFS keeps in place of one, or the commit number of another repository.
 * The folder can have Git print a picture as text. Git itself knows a picture by the character zero. */
const unreadable = (file: string) => /^Binary files .+ differ$/m.test(file) || file.includes('\0')
  || /^(?:(?:new|deleted) file mode|index \S+) 160000$/m.test(file)
  || /^[ +-]version https:\/\/git-lfs\.github\.com\/spec\/v1$/m.test(file) && /^[+-]oid sha256:[0-9a-f]{64}$/m.test(file);

/** Give the reviewer the exact, bounded committed diff. A run that only reads
 * must not depend on shell approvals to discover what it is reviewing. */
export function queueReviewDiff(work: CardWork): string {
  // `.gitmodules` of the reviewed folder could hide a changed repository, so nothing there decides what is shown.
  const result = reviewGit(work, 'diff', '--no-ext-diff', '--no-textconv', '--full-index', '--no-color', '--src-prefix=a/', '--dst-prefix=b/',
    '--submodule=short', '--ignore-submodules=none');
  const overflow = (result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOBUFS';
  if (!overflow && (result.error || result.status !== 0) || !result.stdout?.trim())
    throw new Error('Independent review could not read the committed Git diff.');
  const diff = result.stdout.trimEnd();
  const files = changedFiles(diff), unseen = files.filter(unreadable).map(fileName);
  // A shortened change or a picture nobody looked at must never count as reviewed.
  if (unseen.length)
    throw new Error(`Independent review reads only text and cannot see ${clip(unseen.slice(0, 3).join(', '), 300)}${unseen.length > 3 ? ' …' : ''}. Review this change yourself.`);
  const largest = files.reduce((most, file) => file.length > most.length ? file : most, '');
  if (overflow || diff.length > MAX_DIFF)
    throw new Error(`This change is too large for the independent review, most of it is in ${clip(fileName(largest), 300)}. The review reads up to 100,000 characters. Review it yourself or split the task.`);
  const commits = reviewGit(work, 'log', '--no-show-signature', '--format=commit %H%nAuthor: %an <%ae>%nSubject: %s', '--name-status');
  if (commits.error || commits.status !== 0 || !commits.stdout?.trim() || commits.stdout.length > MAX_COMMITS)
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
  const launches = db.prepare('PRAGMA table_info(queue_review_launches)').all() as Array<{ name: string }>;
  if (!launches.some(column => column.name === 'refusal')) db.exec('ALTER TABLE queue_review_launches ADD COLUMN refusal TEXT');
  if (!launches.some(column => column.name === 'released_at')) db.exec('ALTER TABLE queue_review_launches ADD COLUMN released_at TEXT');
}

/** A review leaves no work of its own. The mark keeps views from showing it as the result of its card. */
export function markReviews(db: Database.Database, sessions: Session[]): Session[] {
  if (!sessions.length) return sessions;
  const rows = db.prepare(`SELECT r.session_id AS id, r.source_head AS head, r.refusal, r.released_at AS released
    FROM queue_review_launches r JOIN sessions s ON s.id = r.session_id WHERE s.project_id = ?`)
    .all(sessions[0]!.projectId) as { id: string; head: string; refusal: string | null; released: string | null }[];
  if (!rows.length) return sessions;
  const reviews = new Map(rows.map(({ id, head, refusal, released }): [string, SessionReview] =>
    [id, { verdict: released ? 'released' : refusal ? 'refused' : 'open', head }]));
  return sessions.map(session => reviews.has(session.id) ? { ...session, review: reviews.get(session.id)! } : session);
}

/** The last answer about exactly this commit. Work after it was never reviewed. */
export function reviewOfCommit(db: Database.Database, cardId: string, head: string): Pick<AgentReviewAnswer, 'by' | 'verdict'> | null {
  const row = db.prepare(`SELECT a.name AS by, r.released_at AS released FROM queue_review_launches r
    JOIN sessions s ON s.id = r.session_id JOIN agents a ON a.id = s.agent_id
    WHERE s.card_id = ? AND r.source_head = ? AND (r.released_at IS NOT NULL OR r.refusal IS NOT NULL)
    ORDER BY s.started_at DESC, s.rowid DESC LIMIT 1`).get(cardId, head) as { by: string; released: string | null } | undefined;
  return row ? { by: row.by, verdict: row.released ? 'released' : 'refused' } : null;
}

export function recordQueueReviewLaunch(store: StudioStore, input: {
  sessionId: string; sourceHead: string; targetHead: string;
}): void {
  store.db.prepare('INSERT INTO queue_review_launches (session_id, source_head, target_head) VALUES (?, ?, ?)')
    .run(input.sessionId, input.sourceHead, input.targetHead);
}

const outputLines = (output: string) => output.replace(/\r/g, '').trimEnd().split('\n').map((line) => line.trim());

/** A reviewer that ended in the usual way without its release has said why instead. True once its words are saved. */
export function recordReviewRefusal(store: StudioStore, session: Session, finalOutput: string): boolean {
  const lines = outputLines(finalOutput);
  if (session.state !== 'exited' || session.exitCode !== 0 || lines.at(-1) === DONE_MARKER && lines.at(-2) === REVIEW_PASS_MARKER
    // Whoever ran into a usage limit has judged nothing.
    || store.db.prepare('SELECT 1 FROM session_limit_waits WHERE session_id = ?').get(session.id)) return false;
  const said = finalOutput.replace(/\r/g, '').split('\n').filter(line => ![DONE_MARKER, REVIEW_PASS_MARKER].includes(line.trim())).join('\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').trim();
  return Boolean(said) && store.db.prepare('UPDATE queue_review_launches SET refusal = ? WHERE session_id = ?')
    .run(clip(redactSensitiveText(said).text, MAX_REFUSAL), session.id).changes === 1;
}

/** The last step before the review whose agent may change files. */
function correctingStep(store: StudioStore, { steps }: Workflow): number | null {
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index]!;
    if (!step.qualityReview && step.agentId && phaseRules(store, step.columnId).access !== 'read-only') return index;
  }
  return null;
}

/** The last review of the card in this route that ended with an answer. One that was stopped or broke off has not said anything new. */
const lastReview = (store: StudioStore, workflowId: string, cardId: string) => store.db.prepare(`SELECT r.session_id AS sessionId, r.refusal AS text, s.ended_at AS at,
    EXISTS(SELECT 1 FROM sessions l WHERE l.card_id = s.card_id AND l.rowid > s.rowid AND l.id NOT IN (SELECT session_id FROM queue_review_launches)) AS later
  FROM queue_review_launches r JOIN sessions s ON s.id = r.session_id JOIN session_usage_origins o ON o.session_id = s.id
  WHERE s.card_id = ? AND o.workflow_id = ? AND (r.refusal IS NOT NULL OR s.state = 'exited' AND s.exit_code = 0) ORDER BY s.rowid DESC LIMIT 1`)
  .get(cardId, workflowId) as { sessionId: string; text: string | null; at: string; later: number } | undefined;

/** Why the last review of this card in the route held the work back. The next one begins with these points instead of finding them anew. */
export function heldBackFor(store: StudioStore, workflowId: string, cardId: string): string | undefined {
  const said = lastReview(store, workflowId, cardId)?.text;
  return said ? clip(said, MAX_EARLIER) : undefined;
}

/** What the review said about the cards it did not release in this step. */
export function refusedReview(store: StudioStore, workflow: Workflow, progress: readonly WorkflowStepCard[]): RefusedReview | undefined {
  if (!workflow.steps[workflow.currentStep]?.qualityReview) return undefined;
  const cards = progress.flatMap(({ cardId, sessionId, state }) => {
    const said = state === 'needs_review' ? lastReview(store, workflow.id, cardId) : undefined;
    // After a correction these words are about an older version than the one whose review was stopped.
    if (!said?.text || said.later && said.sessionId !== sessionId) return [];
    return [{ cardId, sessionId: said.sessionId, text: said.text, at: said.at, ...(said.later && { later: true as const }) }];
  });
  return cards.length ? { cards, step: correctingStep(store, workflow) } : undefined;
}

/** The words the agent of this step has to work on. A newer answer about the card in this route settles them. */
export function reviewPoints(store: StudioStore, workflow: Workflow, cardId: string): ReworkPoints[] {
  if (!workflow.steps.at(-1)?.qualityReview || correctingStep(store, workflow) !== workflow.currentStep) return [];
  const reason = lastReview(store, workflow.id, cardId)?.text;
  return reason ? [{ about: 'review', command: null, reason, points: [] }] : [];
}

type Verdict = { session: Session; workflow: Workflow; stepIndex: number; finalOutput: string };

/** A review verdict is only recorded for a distinct, read-only process on the card's exact Git revision. */
export function recordQueueAgentReview(store: StudioStore, input: Verdict): boolean {
  const released = releases(store, input);
  if (released) store.db.prepare('UPDATE queue_review_launches SET released_at = ? WHERE session_id = ?').run(new Date().toISOString(), input.session.id);
  return released;
}

/** Whoever worked on the card in this route is not independent, also where the card brought its own agent for that. */
export const workedOn = (db: Database.Database, workflowId: string, cardId: string, agentId: string): boolean => Boolean(db.prepare(`SELECT 1 FROM sessions s
  JOIN session_usage_origins o ON o.session_id = s.id LEFT JOIN queue_review_launches r ON r.session_id = s.id
  WHERE o.workflow_id = ? AND s.card_id = ? AND s.agent_id = ? AND r.session_id IS NULL`).get(workflowId, cardId, agentId));

function releases(store: StudioStore, input: Verdict): boolean {
  const { session, workflow, stepIndex, finalOutput } = input;
  if (basisSessionBlocker(store, session.id) || basisWorkflowBlocker(store, workflow.id)) return false;
  const step = workflow.steps[stepIndex];
  if (!step?.qualityReview || stepIndex !== workflow.steps.length - 1 || !step.agentId || step.agentId !== session.agentId
    || !step.useWorktree || step.parallel || session.state !== 'exited' || session.exitCode !== 0
    || !workflow.steps.slice(0, stepIndex).some((item) => item.agentId && item.agentId !== step.agentId)
    || workflow.steps.slice(0, stepIndex).some((item) => item.agentId === step.agentId)
    || workedOn(store.db, workflow.id, session.cardId, step.agentId)) return false;
  if (outputLines(finalOutput).at(-2) !== REVIEW_PASS_MARKER) return false;
  const evidence = sessionRunEvidence(store, { projectId: session.projectId, sessionId: session.id });
  const launch = evidence.launch?.git;
  const result = evidence.gitResult?.git;
  const source = reviewCardWorktree(store, session.cardId);
  const reviewedDiff = store.db.prepare('SELECT source_head AS sourceHead, target_head AS targetHead FROM queue_review_launches WHERE session_id = ?')
    .get(session.id) as { sourceHead: string; targetHead: string } | undefined;
  if (!launch || !result || !source || launch.scope !== 'card-worktree' || result.scope !== 'card-worktree'
    || launch.dirty !== false || result.dirty !== false || !launch.head || launch.head !== result.head
    || !reviewedDiff || reviewedDiff.sourceHead !== launch.head
    || result.head !== source.sourceHead || session.worktreePath !== source.path
    || !canReview(store, workflow, source)) return false;
  const exact = source.canFastForward && reviewedDiff.targetHead === source.targetHead;
  if (!exact) return !adoptsUnseen(store, workflow);
  const queue = store.projectQueue(session.projectId);
  // The same read-only stage may be used in a manually started workflow, and the queue may have been started again since it
  // took the card. The verdict counts there, but only the claim of the current start may create an auto-merge receipt.
  if (queue.state !== 'running' || !queueWorkflowIds(queue).includes(workflow.id)) return true;
  const activation = store.db.prepare(`SELECT a.id FROM queue_activations a
    JOIN queue_runs q ON q.activation_id = a.id
    WHERE a.project_id = ? AND a.ended_at IS NULL AND q.workflow_id = ? AND q.card_id = ?`)
    .get(session.projectId, workflow.id, session.cardId) as { id: string } | undefined;
  if (!activation) return true;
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

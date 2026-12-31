import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { DONE_MARKER, type CardStart, type SessionRunner } from '../../src/main/cli';
import { keepDecision } from '../../src/main/decisions';
import { addStarterRules, updateReviewRule } from '../../src/main/review-rules';
import { joinDivergentIntegration } from '../../src/main/divergent-integration';
import { integrationEvidence, setIntegrationTestScript, runIntegrationTest } from '../../src/main/integration-evidence';
import { advanceAutomaticIntegrations, enqueueIntegration, prepareIntegration, setIntegrationPolicy } from '../../src/main/integration-queue';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { ProjectQueueEngine } from '../../src/main/queue';
import { queueStartPreview, startReviewedProjectQueue } from '../../src/main/queue-start-review';
import { REVIEW_PASS_MARKER, markReviews, queueAgentReviewMatches, queueReviewDiff, workToReview } from '../../src/main/queue-agent-review';
import { confirmTaskRevision, taskRevisionHistory } from '../../src/main/task-revisions';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';
import type { Session } from '../../src/shared/types';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();

function fixture(queueMode = false, kind: 'codex' | 'claude' = 'codex', more = 0) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-agent-review-'));
  roots.push(root);
  const repo = join(root, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'README.md'), 'Synthetic review fixture\n');
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'synthetic-review', version: '1.0.0',
    scripts: { verify: 'node -e "process.exit(0)"' } }));
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Baseline');
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic review', path: repo });
  const columns = store.snapshot(project.id).columns;
  const writer = store.saveAgent({ name: 'Writer', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
  const reviewer = store.saveAgent({ name: 'Read-only reviewer', kind, command: kind, args: [], model: null, enabled: true });
  const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Synthetic change' });
  const templateCard = queueMode ? store.createCard({ projectId: project.id, columnId: columns[1]!.id, title: 'Template' }) : null;
  const others = Array.from({ length: more }, (_, index) => store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: `Synthetic change ${index + 2}` }));
  const route = store.createWorkflow({ projectId: project.id, name: 'Write and review', cardIds: [templateCard?.id ?? card.id, ...others.map(item => item.id)], steps: [
    { id: 'write', columnId: columns[2]!.id, agentId: writer.id, requireApproval: false, useWorktree: true },
    { id: 'review', columnId: columns[3]!.id, agentId: reviewer.id, requireApproval: false, useWorktree: true, qualityReview: true },
  ] });
  const started: Array<{ session: Session; readOnly: boolean; review: CardStart['review']; input: CardStart & { agentId: string } }> = [];
  const runner = { start: (input: CardStart & { agentId: string }) => {
    const tree = ensureCardWorktree(store, input.cardId);
    const session = reserveCardSession(store, { cardId: input.cardId, agentId: input.agentId, worktreePath: tree.path });
    if (input.readOnly) recordSessionLaunch(store, { sessionId: session.id, agentName: reviewer.name,
      agentKind: reviewer.kind, mode: 'one-shot', configuredModel: null, configuredEffort: null,
      profileArgumentCount: 0, sources: ['manual-prompt'], promptDelivery: 'argv',
      git: captureRunGit(tree.path, 'card-worktree') });
    started.push({ session, readOnly: input.readOnly === true, review: input.review, input });
    return session;
  }, stop: () => undefined } as unknown as SessionRunner;
  const engine = new WorkflowEngine(store, runner);
  const queue = queueMode ? new ProjectQueueEngine(store, engine) : null;
  return { store, repo, project, card, others, route, writer, reviewer, started, engine, queue };
}

type Fixture = ReturnType<typeof fixture>;
const PASSED = `No blocking findings.\n${REVIEW_PASS_MARKER}\n${DONE_MARKER}`;
const view = (f: Fixture) => {
  const { state, currentStep, pauseReason, updatedAt } = f.store.workflow(f.route.id);
  return { state, currentStep, pauseReason, updatedAt };
};
const last = (f: Fixture) => f.started.at(-1)!;

/** The agent of the run that began last writes a file, commits it and ends. */
function write(f: Fixture, name: string, text: string) {
  const { session } = last(f), { path } = f.store.cardWorktree(session.cardId)!;
  writeFileSync(join(path, name), text);
  git(path, 'add', '.');
  git(path, '-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', `Write ${name}`);
  f.store.appendOutput(session.id, DONE_MARKER);
  f.engine.onSessionFinished(f.store.finishSession(session.id, 'exited', 0));
}

/** The reviewer that began last ends with these words. */
async function answer(f: Fixture, said: string | null, exitCode = 0): Promise<Session> {
  const { session, readOnly } = last(f);
  expect(readOnly).toBe(true);
  await recordSessionGitResult(f.store, session.id, f.store.cardWorktree(session.cardId)!.path);
  f.engine.onSessionFinished(f.store.finishSession(session.id, exitCode ? 'failed' : 'exited', exitCode), said);
  return session;
}

async function reachReview(f: ReturnType<typeof fixture>, alreadyStarted = false): Promise<Session> {
  if (!alreadyStarted) f.engine.setState({ id: f.route.id, state: 'running' });
  const writerSession = f.started[0]!.session;
  const tree = f.store.cardWorktree(f.card.id)!;
  writeFileSync(join(tree.path, 'result.txt'), 'reviewed\n');
  git(tree.path, 'add', 'result.txt');
  git(tree.path, '-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Synthetic result');
  f.store.appendOutput(writerSession.id, DONE_MARKER);
  f.engine.onSessionFinished(f.store.finishSession(writerSession.id, 'exited', 0));
  expect(f.started).toHaveLength(2);
  expect(f.started[1]!.readOnly).toBe(true);
  expect(f.started[1]!.review?.diff).toContain('diff --git a/result.txt b/result.txt');
  expect(f.started[1]!.review?.sourceHead).toBe(git(tree.path, 'rev-parse', 'HEAD'));
  const reviewerSession = f.started[1]!.session;
  await recordSessionGitResult(f.store, reviewerSession.id, tree.path);
  return reviewerSession;
}

it.each(['codex', 'claude'] as const)('completes a manual read-only reviewer step of %s without issuing an automatic queue receipt', async kind => {
  const f = fixture(false, kind);
  try {
    const reviewSession = await reachReview(f);
    f.engine.onSessionFinished(f.store.finishSession(reviewSession.id, 'exited', 0),
      `No blocking findings.\n${REVIEW_PASS_MARKER}\n${DONE_MARKER}`);
    expect(f.store.workflow(f.route.id).state).toBe('done');
    expect((f.store.db.prepare('SELECT COUNT(*) AS count FROM queue_agent_reviews').get() as { count: number }).count).toBe(0);
    expect(git(f.repo, 'rev-parse', 'HEAD')).not.toBe(git(f.store.cardWorktree(f.card.id)!.path, 'rev-parse', 'HEAD'));
  } finally { f.store.close(); }
}, 60_000);

it('marks a review with its answer and leaves the run that did the work as it is', async () => {
  const f = fixture();
  try {
    const session = await reachReview(f), head = last(f).review!.sourceHead;
    const marks = () => markReviews(f.store.db, f.store.snapshot(f.project.id).sessions).map(({ id, review }) => [id, review]);
    const work = [f.started[0]!.session.id, undefined];
    // Until it has ended with one of the two answers it has not said anything.
    expect(marks()).toEqual(expect.arrayContaining([work, [session.id, { verdict: 'open', head }]]));
    await answer(f, 'The points are counted twice.\n' + DONE_MARKER);
    expect(marks()).toEqual(expect.arrayContaining([work, [session.id, { verdict: 'refused', head }]]));
    // Whoever adopts it reads the answer about exactly the commit that goes in.
    enqueueIntegration(f.store, f.card.id);
    const answered = () => { expect(prepareIntegration(f.store, f.card.id).state).toBe('ready'); return integrationEvidence(f.store, f.card.id).agentReview; };
    expect(answered()).toEqual({ by: 'Read-only reviewer', verdict: 'refused' });
    f.engine.setState({ id: f.route.id, state: 'running', expected: view(f) });
    await answer(f, PASSED);
    expect(answered()).toEqual({ by: 'Read-only reviewer', verdict: 'released' });
    expect(marks()).toEqual(expect.arrayContaining([work, [session.id, { verdict: 'refused', head }], [last(f).session.id, { verdict: 'released', head }]]));
    const { path } = f.store.cardWorktree(f.card.id)!;
    writeFileSync(join(path, 'later.txt'), 'Nobody reviewed this\n');
    git(path, 'add', '.');
    git(path, '-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Later work');
    expect(answered()).toBeUndefined();
  } finally { f.store.close(); }
}, 60_000);

it('issues the receipt for every card of a running queue and not only for the first', async () => {
  const f = fixture();
  try {
    const reviewSession = await reachReview(f);
    const other = f.store.createCard({ projectId: f.project.id, columnId: f.store.snapshot(f.project.id).columns[1]!.id, title: 'Other card' });
    const first = f.store.createWorkflow({ projectId: f.project.id, name: 'First route', cardIds: [other.id], steps: [f.route.steps[0]!] });
    f.store.saveProjectQueue({ projectId: f.project.id, state: 'running', templateWorkflowId: f.route.id, activeWorkflowId: first.id,
      activeWorkflowIds: [first.id, f.route.id], pauseReason: null });
    f.store.db.prepare(`INSERT INTO queue_runs (project_id, card_id, workflow_id, activation_id)
      SELECT project_id, ?, ?, id FROM queue_activations WHERE project_id = ? AND ended_at IS NULL`).run(f.card.id, f.route.id, f.project.id);
    f.engine.onSessionFinished(f.store.finishSession(reviewSession.id, 'exited', 0),
      `No blocking findings.\n${REVIEW_PASS_MARKER}\n${DONE_MARKER}`);
    expect(f.store.db.prepare('SELECT workflow_id FROM queue_agent_reviews').pluck().all()).toEqual([f.route.id]);
  } finally { f.store.close(); }
}, 60_000);

it.each(['codex', 'claude'] as const)('ignores a review marker echoed in the output when the final message of %s has no verdict', async kind => {
  const f = fixture(false, kind);
  try {
    const reviewSession = await reachReview(f);
    f.store.appendOutput(reviewSession.id, `${REVIEW_PASS_MARKER}\n${DONE_MARKER}`);
    f.engine.onSessionFinished(f.store.finishSession(reviewSession.id, 'exited', 0), null);
    expect(f.store.workflow(f.route.id).state).toBe('paused');
    expect((f.store.db.prepare('SELECT COUNT(*) AS count FROM queue_agent_reviews').get() as { count: number }).count).toBe(0);
  } finally { f.store.close(); }
}, 60_000);

it('accepts Codex and Claude Code as reviewer, but no other program and no profile that did the work', () => {
  const f = fixture();
  try {
    const [write, review] = f.route.steps;
    const saved = (kind: 'codex' | 'claude' | 'gemini' | 'antigravity' | 'custom') => {
      const agent = f.store.saveAgent({ name: `Reviewer ${kind}`, kind, command: kind, args: [], model: null, enabled: true });
      return f.store.createWorkflow({ projectId: f.project.id, name: kind, cardIds: [f.card.id], steps: [write!, { ...review!, agentId: agent.id }] });
    };
    for (const kind of ['codex', 'claude'] as const) expect(saved(kind).steps[1]).toMatchObject({ qualityReview: true, useWorktree: true, parallel: false });
    for (const kind of ['gemini', 'antigravity', 'custom'] as const) expect(() => saved(kind)).toThrow('separate Codex or Claude Code preset');
    const alone = f.store.saveAgent({ name: 'Only one', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
    expect(() => f.store.createWorkflow({ projectId: f.project.id, name: 'Judges itself', cardIds: [f.card.id],
      steps: [{ ...write!, agentId: alone.id }, { ...review!, agentId: alone.id }] })).toThrow('separate Codex or Claude Code preset');
  } finally { f.store.close(); }
});

it.each(['codex', 'claude'] as const)('keeps what a review of %s said and lets the agent before it correct exactly that', async kind => {
  const f = fixture(false, kind), said = '**Not released.** The second report still gives points:\n\n- first 10\n- then 20';
  try {
    await reachReview(f);
    const refused = await answer(f, `${said}\n${DONE_MARKER}`), expected = view(f);
    const paused = f.store.workflow(f.route.id);
    expect(paused).toMatchObject({ state: 'paused', currentStep: 1, pauseReason: 'review',
      refused: { step: 0, cards: [{ cardId: f.card.id, sessionId: refused.id, text: said }] } });
    // It is an answer and no failed start.
    expect(paused.startError).toBeUndefined();
    expect(paused.refused!.cards[0]).not.toHaveProperty('later');

    const correct = (seen = expected) => f.engine.setState({ id: f.route.id, state: 'running', correct: true, expected: seen });
    expect(() => correct({ ...expected, updatedAt: 'earlier' })).toThrow('Workflow changed');
    expect(f.started).toHaveLength(2);
    expect(correct()).toMatchObject({ state: 'running', currentStep: 0 });
    expect(f.started).toHaveLength(3);
    expect(last(f)).toMatchObject({ readOnly: false, input: { agentId: f.writer.id, useWorktree: true, stage: { number: 1, total: 2 },
      rework: [{ about: 'review', command: null, reason: said, points: [] }] } });
    // The second click of a double click.
    expect(() => correct()).toThrow('Workflow changed');
    expect(f.started).toHaveLength(3);

    write(f, 'result.txt', 'corrected\n');
    expect(f.started).toHaveLength(4);
    expect(last(f)).toMatchObject({ readOnly: true, input: { agentId: f.reviewer.id } });
    expect(last(f).input.rework).toBeUndefined();
    expect(last(f).review!.diff).toContain('+corrected');
    // The next review knows why the last one held the work back, and sees more of the project than the change.
    expect(last(f).review).toMatchObject({ earlier: said, around: expect.stringContaining('Also in the project, not shown: README.md') });
    expect(f.started[1]!.review!.earlier).toBeUndefined();
    expect(last(f).review!.sourceHead).not.toBe(f.started[1]!.review!.sourceHead);
    await answer(f, PASSED);
    expect(f.store.workflow(f.route.id)).toMatchObject({ state: 'done' });
    expect(f.store.workflow(f.route.id).refused).toBeUndefined();
  } finally { f.store.close(); }
}, 60_000);

it('has the same version reviewed again without sending anything back', async () => {
  const f = fixture();
  try {
    await reachReview(f);
    await answer(f, 'I could not see how the second report is handled.');
    f.engine.setState({ id: f.route.id, state: 'running', expected: view(f) });
    expect(f.started).toHaveLength(3);
    expect(last(f)).toMatchObject({ readOnly: true, review: { sourceHead: f.started[1]!.review!.sourceHead } });
    expect(f.store.workflow(f.route.id).refused).toBeUndefined();
    await answer(f, PASSED);
    expect(f.store.workflow(f.route.id).state).toBe('done');
  } finally { f.store.close(); }
}, 60_000);

it('keeps the refusal while another review of the same version was stopped before it answered', async () => {
  const f = fixture(), said = 'The second report still gives points.';
  const stopReview = () => {
    f.engine.setState({ id: f.route.id, state: 'running', expected: view(f) });
    expect(last(f).readOnly).toBe(true);
    f.engine.setState({ id: f.route.id, state: 'paused' });
    f.engine.onSessionFinished(f.store.finishSession(last(f).session.id, 'stopped', null));
    return f.store.workflow(f.route.id).refused;
  };
  try {
    await reachReview(f);
    const refused = await answer(f, said);
    expect(stopReview()).toEqual({ step: 0, cards: [expect.objectContaining({ sessionId: refused.id, text: said })] });
    f.engine.setState({ id: f.route.id, state: 'running', correct: true, expected: view(f) });
    expect(last(f)).toMatchObject({ readOnly: false, input: { rework: [{ about: 'review', reason: said }] } });
    // Nobody has judged the corrected version yet.
    write(f, 'result.txt', 'corrected\n');
    f.engine.setState({ id: f.route.id, state: 'paused' });
    f.engine.onSessionFinished(f.store.finishSession(last(f).session.id, 'stopped', null));
    expect(f.store.workflow(f.route.id)).toMatchObject({ state: 'paused', currentStep: 1, pauseReason: 'review' });
    expect(f.store.workflow(f.route.id).refused).toBeUndefined();
  } finally { f.store.close(); }
}, 60_000);

it('asks again before the corrected version goes into a review that needs an approval', async () => {
  const f = fixture(), go = (correct = false) => f.engine.setState({ id: f.route.id, state: 'running', expected: view(f), ...(correct && { correct: true as const }) });
  try {
    f.store.db.prepare("UPDATE workflows SET steps_json = json_set(steps_json, '$[1].requireApproval', json('true')) WHERE id = ?").run(f.route.id);
    go();
    for (const [text, said] of [['first', 'The second report still gives points.'], ['corrected', PASSED]] as const) {
      write(f, 'result.txt', `${text}\n`);
      expect(last(f).readOnly).toBe(false);
      expect(f.store.workflow(f.route.id)).toMatchObject({ state: 'paused', currentStep: 1, pauseReason: 'approval' });
      go();
      expect(last(f).review!.diff).toContain(`+${text}`);
      await answer(f, said);
      if (said !== PASSED) go(true);
    }
    expect(f.store.workflow(f.route.id).state).toBe('done');
  } finally { f.store.close(); }
}, 60_000);

it('takes only an answer for a refusal, never a run that broke off or a task that changed', async () => {
  const f = fixture(), again = () => f.engine.setState({ id: f.route.id, state: 'running', expected: view(f) });
  const open = () => { const flow = f.store.workflow(f.route.id); expect(flow).toMatchObject({ state: 'paused', pauseReason: 'review' }); return flow.refused; };
  try {
    await reachReview(f);
    await answer(f, 'Half an answer', 1);
    expect(open()).toBeUndefined();
    // Without its own words nobody could correct anything.
    expect(() => f.engine.setState({ id: f.route.id, state: 'running', correct: true, expected: view(f) })).toThrow('Workflow changed');
    for (const said of [null, '', `${DONE_MARKER}\n`]) {
      again();
      await answer(f, said);
      expect(open()).toBeUndefined();
    }
    again();
    f.store.db.prepare('INSERT INTO session_limit_waits (session_id, column_id, card_revision, reached_at, round) VALUES (?, ?, 1, ?, 1)')
      .run(last(f).session.id, f.store.card(f.card.id).columnId, new Date().toISOString());
    await answer(f, 'You have reached your usage limit.');
    expect(open()).toBeUndefined();
    const task = { projectId: f.project.id, cardId: f.card.id };
    for (const [description, said] of [['Changed while it was reviewed.', PASSED], ['Changed once more.', 'The result does not do what the task asks for.']] as const) {
      again();
      confirmTaskRevision(f.store, { ...task, expectedContentRevision: taskRevisionHistory(f.store, task).contentRevision, title: f.card.title, description, reason: 'Clearer' });
      await answer(f, said);
      expect(open()).toBeUndefined();
    }
  } finally { f.store.close(); }
}, 60_000);

it('sends back only the card the review did not release', async () => {
  const f = fixture(false, 'codex', 1), other = f.others[0]!;
  try {
    f.engine.setState({ id: f.route.id, state: 'running' });
    write(f, 'first.txt', 'one\n');
    write(f, 'second.txt', 'two\n');
    expect(f.started.map(({ session, readOnly }) => [session.cardId, readOnly])).toEqual([[f.card.id, false], [other.id, false], [f.card.id, true]]);
    await answer(f, PASSED);
    const refused = await answer(f, 'The second card misses its test.');
    expect(f.store.workflow(f.route.id).refused).toMatchObject({ step: 0, cards: [{ cardId: other.id, sessionId: refused.id }] });
    f.engine.setState({ id: f.route.id, state: 'running', correct: true, expected: view(f) });
    write(f, 'second.txt', 'two with a test\n');
    await answer(f, PASSED);
    expect(f.started.slice(4).map(({ session, readOnly }) => [session.cardId, readOnly])).toEqual([[other.id, false], [other.id, true]]);
    expect(f.store.workflow(f.route.id).state).toBe('done');
  } finally { f.store.close(); }
}, 60_000);

it('says when somebody worked on the card since the review, and hides sign-in data in its words', async () => {
  const f = fixture(), secret = `sk-${'a'.repeat(24)}`;
  try {
    await reachReview(f);
    await answer(f, `The file holds ${secret} and must not.`);
    expect(f.store.workflow(f.route.id).refused!.cards[0]).toEqual(expect.objectContaining({ text: 'The file holds [ausgeblendet: API-Schlüssel] and must not.' }));
    const direct = reserveCardSession(f.store, { cardId: f.card.id, agentId: f.writer.id, worktreePath: f.store.cardWorktree(f.card.id)!.path });
    f.store.finishSession(direct.id, 'exited', 0);
    expect(f.store.workflow(f.route.id).refused!.cards[0]).toMatchObject({ later: true });
  } finally { f.store.close(); }
}, 60_000);

it('leaves the correction to the person where no agent before the review may change files', async () => {
  const f = fixture();
  try {
    await reachReview(f);
    await answer(f, 'The result misses its test.');
    f.store.db.prepare("UPDATE workflows SET steps_json = json_set(steps_json, '$[0].agentId', NULL) WHERE id = ?").run(f.route.id);
    expect(f.store.workflow(f.route.id).refused).toMatchObject({ step: null });
    expect(() => f.engine.setState({ id: f.route.id, state: 'running', correct: true, expected: view(f) })).toThrow('Workflow changed');
    expect(f.started).toHaveLength(2);
  } finally { f.store.close(); }
}, 60_000);

it('gives the reviewer a large change whole and names the file it cannot judge', () => {
  const f = fixture();
  try {
    const { path } = ensureCardWorktree(f.store, f.card.id), base = git(path, 'rev-parse', 'HEAD');
    const diff = (files: Record<string, string | Buffer>, repository?: string) => {
      git(path, 'reset', '-q', '--hard', base);
      mkdirSync(join(path, 'Bilder'), { recursive: true });
      for (const [name, content] of Object.entries(files)) writeFileSync(join(path, name), content);
      git(path, 'add', '.');
      if (repository) {
        git(path, 'update-index', '--add', '--cacheinfo', `160000,${base},${repository}`);
        mkdirSync(join(path, repository), { recursive: true });
      }
      git(path, '-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Change');
      return queueReviewDiff(workToReview(f.store, f.route, f.card.id));
    };
    const lines = (count: number) => Array.from({ length: count }, (_, index) => `local value${index} = ${index} -- a line of an ordinary module\n`).join('');
    const whole = diff({ 'zug.luau': lines(1200) });
    expect(whole.length).toBeGreaterThan(60_000);
    expect(whole).toContain('+local value0 = 0');
    expect(whole).toContain('+local value1199 = 1199');
    // Only Git itself says that a file is a picture, a line about one does not.
    expect(diff({ 'notes.md': 'Binary files a/x.png and b/x.png differ\nGIT binary patch\n' })).toContain('+GIT binary patch');
    const picture = Buffer.from([0x89, 0x50, 0, 1, 2, 0]);
    expect(() => diff({ 'zug.luau': lines(2), 'Bilder/Zug größer.png': picture })).toThrow('cannot see Bilder/Zug größer.png. Review this change yourself.');
    expect(() => diff({ 'a.png': picture, 'b.png': picture, 'c.png': picture, 'd.png': picture })).toThrow('cannot see a.png, b.png, c.png ….');
    // Git LFS keeps a short text in place of the picture, and another repository is only a commit number.
    const pointer = (digit: string) => `version https://git-lfs.github.com/spec/v1\noid sha256:${digit.repeat(64)}\nsize 48213\n`;
    expect(() => diff({ 'zug.luau': lines(2), 'Bilder/Wagen.png': pointer('a') })).toThrow('cannot see Bilder/Wagen.png. Review');
    expect(diff({ 'notes.md': 'A pointer begins with this line:\nversion https://git-lfs.github.com/spec/v1\n' })).toContain('+version https://git-lfs');
    expect(() => diff({ 'zug.luau': lines(2) }, 'module')).toThrow('cannot see module. Review');
    // The checked folder itself may not hide it, neither by a setting nor by calling a picture a text.
    expect(() => diff({ 'zug.luau': lines(2), '.gitattributes': '*.png diff\n', 'Bilder/Wagen.png': picture })).toThrow('cannot see Bilder/Wagen.png. Review');
    expect(() => diff({ 'zug.luau': lines(2), '.gitmodules': '[submodule "module"]\n\tpath = module\n\turl = ./module\n\tignore = all\n' }, 'module')).toThrow('cannot see module. Review');
    expect(() => diff({ 'klein.luau': lines(20), 'Land schaft.luau': lines(2500) })).toThrow('most of it is in Land schaft.luau.');
  } finally { f.store.close(); }
}, 60_000);

/** Another card, or the person, brings something into the project. */
function projectMovesOn(f: Fixture, name: string): string {
  writeFileSync(join(f.repo, name), 'Of another card\n');
  git(f.repo, 'add', '--', name);
  git(f.repo, '-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', `Adopt ${name}`);
  return git(f.repo, 'rev-parse', 'HEAD');
}

it('reviews the work of the card itself while other cards go into the project beside it', async () => {
  const f = fixture();
  try {
    const base = git(f.repo, 'rev-parse', 'HEAD');
    f.engine.setState({ id: f.route.id, state: 'running' });
    projectMovesOn(f, 'first.txt');
    write(f, 'result.txt', 'reviewed\n');
    const { review, session } = last(f), head = git(f.store.cardWorktree(f.card.id)!.path, 'rev-parse', 'HEAD');
    expect([last(f).readOnly, review?.targetHead, review?.sourceHead]).toEqual([true, base, head]);
    expect(review!.diff).toContain('diff --git a/result.txt b/result.txt');
    // Read against the present project, the work of the other card would look deleted.
    expect(review!.diff).not.toContain('first.txt');
    projectMovesOn(f, 'second.txt');
    await answer(f, PASSED);
    expect(f.store.workflow(f.route.id).state).toBe('done');
    expect(markReviews(f.store.db, f.store.snapshot(f.project.id).sessions).find(({ id }) => id === session.id)?.review).toEqual({ verdict: 'released', head });
    // Both states still have to be joined and looked at before anything goes in.
    enqueueIntegration(f.store, f.card.id);
    expect(prepareIntegration(f.store, f.card.id)).toMatchObject({ state: 'blocked', reason: expect.stringContaining('Branches sind auseinander') });
    joinDivergentIntegration(f.store, f.card.id);
    expect(prepareIntegration(f.store, f.card.id).state).toBe('ready');
    expect(integrationEvidence(f.store, f.card.id)).toMatchObject({ agentReview: { by: 'Read-only reviewer', verdict: 'released', joined: true }, untested: { others: true } });
  } finally { f.store.close(); }
}, 60_000);

it('rejects a verdict if the card worktree changed after the recorded Git result', async () => {
  const f = fixture();
  try {
    const reviewSession = await reachReview(f);
    writeFileSync(join(f.store.cardWorktree(f.card.id)!.path, 'unreviewed.txt'), 'new change\n');
    f.engine.onSessionFinished(f.store.finishSession(reviewSession.id, 'exited', 0),
      `No blocking findings.\n${REVIEW_PASS_MARKER}\n${DONE_MARKER}`);
    expect(f.store.workflow(f.route.id).state).toBe('paused');
    expect((f.store.db.prepare('SELECT COUNT(*) AS count FROM queue_agent_reviews').get() as { count: number }).count).toBe(0);
  } finally { f.store.close(); }
}, 60_000);

it('blocks an unattended queue start whose route has no final independent review', () => {
  const f = fixture(true);
  try {
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
    f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
    setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
    f.store.setQueueAutoIntegrateUnreviewed({ projectId: f.project.id, enabled: true, confirm: true });
    const oldRoute = f.store.createWorkflow({ projectId: f.project.id, name: 'Old route',
      cardIds: f.route.cardIds, steps: [f.route.steps[0]!] });
    expect(() => queueStartPreview(f.store, { projectId: f.project.id,
      templateWorkflowId: oldRoute.id, durationHours: 1 })).toThrow(/final independent review step/);
    expect(f.store.projectQueue(f.project.id).state).toBe('off');
  } finally { f.queue?.dispose(); f.store.close(); }
});

/** The queue adopts by itself what its tests and its review have passed. */
function startUnattended(f: Fixture) {
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
    f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
    f.store.setQueueAutoApproveRouteSteps({ projectId: f.project.id, enabled: true, confirm: true });
    setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
    f.store.setQueueAutoIntegrateUnreviewed({ projectId: f.project.id, enabled: true, confirm: true });
    const endAt = new Date(Date.now() + 10 * 60_000).toISOString();
    const preview = queueStartPreview(f.store, { projectId: f.project.id,
      templateWorkflowId: f.route.id, durationHours: 0, endAt });
    expect(preview.route.steps.at(-1)).toContain('unabhängiger Review');
    startReviewedProjectQueue(f.store, f.queue!, { projectId: f.project.id, state: 'running',
      templateWorkflowId: f.route.id, durationHours: 0, endAt, reviewToken: preview.token });
}

it('keeps to exactly the state that goes in where nobody looks at the joined result', async () => {
  const f = fixture(true);
  try {
    startUnattended(f);
    await reachReview(f, true);
    projectMovesOn(f, 'first.txt');
    await answer(f, PASSED);
    const flow = () => f.store.workflow(f.store.projectQueue(f.project.id).activeWorkflowId!);
    expect([flow().state, flow().startError?.message]).toEqual(['paused', expect.stringContaining('clean, matching Git evidence is missing')]);
    expect(f.store.db.prepare('SELECT COUNT(*) FROM queue_agent_reviews').pluck().get()).toBe(0);
  } finally { f.queue?.dispose(); f.store.close(); }
}, 120_000);

it('binds a queue reviewer verdict to its start and Git pair before local automatic integration', async () => {
  const f = fixture(true);
  try {
    startUnattended(f);
    const reviewSession = await reachReview(f, true);
    const activeWorkflowId = f.store.projectQueue(f.project.id).activeWorkflowId!;
    f.engine.onSessionFinished(f.store.finishSession(reviewSession.id, 'exited', 0),
      `No blocking findings.\n${REVIEW_PASS_MARKER}\n${DONE_MARKER}`);
    expect(f.store.workflow(activeWorkflowId).state).toBe('done');
    const activation = f.store.db.prepare('SELECT id FROM queue_activations WHERE project_id = ? AND ended_at IS NULL')
      .get(f.project.id) as { id: string };
    const tree = f.store.cardWorktree(f.card.id)!;
    const sourceHead = git(tree.path, 'rev-parse', 'HEAD');
    const targetHead = git(f.repo, 'rev-parse', 'HEAD');
    const bound = { projectId: f.project.id, cardId: f.card.id, workflowId: activeWorkflowId,
      activationId: activation.id, sourceHead, targetHead };
    expect(queueAgentReviewMatches(f.store, bound)).toBe(true);
    expect(queueAgentReviewMatches(f.store, { ...bound, activationId: 'earlier-start' })).toBe(false);
    expect(queueAgentReviewMatches(f.store, { ...bound, sourceHead: targetHead })).toBe(false);
    expect(queueAgentReviewMatches(f.store, { ...bound, targetHead: sourceHead })).toBe(false);
    enqueueIntegration(f.store, f.card.id);
    expect(prepareIntegration(f.store, f.card.id).state).toBe('ready');
    expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
    const script = f.store.db.prepare('SELECT auto_test_script_hash AS hash FROM project_queues WHERE project_id = ?')
      .get(f.project.id) as { hash: string };
    const test = async () => expect((await runIntegrationTest(f.store, f.card.id, 30_000, script.hash, activation.id)).state).toBe('passed');
    // Nobody would see here that this decision may concern the card.
    const unsure = keepDecision(f.store, { projectId: f.project.id, what: 'Das Fenster im Synthetic-Bereich bleibt offen.', why: '', replaces: [], language: 'de' });
    expect(prepareIntegration(f.store, f.card.id).state).toBe('ready');
    await test();
    expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(targetHead);
    f.store.deleteNote(unsure.id);
    expect(prepareIntegration(f.store, f.card.id).state).toBe('ready');
    await test();
    // The person has said already that this one does not concern the result.
    const [talk] = addStarterRules(f.store, { projectId: f.project.id, rules: ['Antworte auf Deutsch.'] });
    expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
    updateReviewRule(f.store, { projectId: f.project.id, id: talk!.id, talkOnly: true });
    expect(integrationEvidence(f.store, f.card.id)).toMatchObject({ test: { current: true }, requirements: { changed: [], nearby: [{ kind: 'rule', talkOnly: true }] } });
    expect(advanceAutomaticIntegrations(f.store)).toMatchObject([{ state: 'integrated', reviewMode: 'queue-unattended' }]);
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(sourceHead);
  } finally { f.queue?.dispose(); f.store.close(); }
}, 120_000);

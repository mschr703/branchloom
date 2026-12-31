import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { DONE_MARKER, type CardStart, type SessionRunner } from '../../src/main/cli';
import { keepDecision } from '../../src/main/decisions';
import { setIntegrationTestScript, runIntegrationTest } from '../../src/main/integration-evidence';
import { advanceAutomaticIntegrations, enqueueIntegration, prepareIntegration, setIntegrationPolicy } from '../../src/main/integration-queue';
import { ensureCardWorktree, reviewCardWorktree } from '../../src/main/git-worktree';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { ProjectQueueEngine } from '../../src/main/queue';
import { queueStartPreview, startReviewedProjectQueue } from '../../src/main/queue-start-review';
import { REVIEW_PASS_MARKER, queueAgentReviewMatches, queueReviewDiff } from '../../src/main/queue-agent-review';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';
import type { Session } from '../../src/shared/types';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();

function fixture(queueMode = false, kind: 'codex' | 'claude' = 'codex') {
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
  const route = store.createWorkflow({ projectId: project.id, name: 'Write and review', cardIds: [templateCard?.id ?? card.id], steps: [
    { id: 'write', columnId: columns[2]!.id, agentId: writer.id, requireApproval: false, useWorktree: true },
    { id: 'review', columnId: columns[3]!.id, agentId: reviewer.id, requireApproval: false, useWorktree: true, qualityReview: true },
  ] });
  const started: Array<{ session: Session; readOnly: boolean; review: CardStart['review'] }> = [];
  const runner = { start: (input: CardStart & { agentId: string }) => {
    const tree = ensureCardWorktree(store, input.cardId);
    const session = reserveCardSession(store, { cardId: input.cardId, agentId: input.agentId, worktreePath: tree.path });
    if (input.readOnly) recordSessionLaunch(store, { sessionId: session.id, agentName: reviewer.name,
      agentKind: reviewer.kind, mode: 'one-shot', configuredModel: null, configuredEffort: null,
      profileArgumentCount: 0, sources: ['manual-prompt'], promptDelivery: 'argv',
      git: captureRunGit(tree.path, 'card-worktree') });
    started.push({ session, readOnly: input.readOnly === true, review: input.review });
    return session;
  }, stop: () => undefined } as unknown as SessionRunner;
  const engine = new WorkflowEngine(store, runner);
  const queue = queueMode ? new ProjectQueueEngine(store, engine) : null;
  return { store, repo, project, card, route, writer, reviewer, started, engine, queue };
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

it('gives the reviewer a large change whole and names the file it cannot judge', () => {
  const f = fixture();
  try {
    const { path } = ensureCardWorktree(f.store, f.card.id), base = git(path, 'rev-parse', 'HEAD');
    const diff = (files: Record<string, string | Buffer>) => {
      git(path, 'reset', '-q', '--hard', base);
      mkdirSync(join(path, 'Bilder'), { recursive: true });
      for (const [name, content] of Object.entries(files)) writeFileSync(join(path, name), content);
      git(path, 'add', '.');
      git(path, '-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Change');
      return queueReviewDiff(reviewCardWorktree(f.store, f.card.id)!);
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
    expect(() => diff({ 'klein.luau': lines(20), 'Land schaft.luau': lines(2500) })).toThrow('most of it is in Land schaft.luau.');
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

it('binds a queue reviewer verdict to its start and Git pair before local automatic integration', async () => {
  const f = fixture(true);
  try {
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
    expect(advanceAutomaticIntegrations(f.store)).toMatchObject([{ state: 'integrated', reviewMode: 'queue-unattended' }]);
    expect(git(f.repo, 'rev-parse', 'HEAD')).toBe(sourceHead);
  } finally { f.queue?.dispose(); f.store.close(); }
}, 120_000);

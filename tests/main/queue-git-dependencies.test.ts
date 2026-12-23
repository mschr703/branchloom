import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DONE_MARKER, type SessionRunner } from '../../src/main/cli';
import { ensureCardWorktree, mergeCardWorktree, reviewCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview, integrationEvidence, runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { advanceAutomaticIntegrations, approveIntegration, enqueueIntegration, integrationQueue, prepareIntegration, setIntegrationPolicy } from '../../src/main/integration-queue';
import { setCardRunDependencies, cardRunGate, reserveCardSession, setProjectRunCapacity } from '../../src/main/parallel-runs';
import { ProjectQueueEngine } from '../../src/main/queue';
import { queueMissingCode } from '../../src/main/queue-git-dependencies';
import { queueStartPreview } from '../../src/main/queue-start-review';
import { queueResults } from '../../src/main/queue-results';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';
import { WAITING_FOR_CARDS } from '../../src/shared/queue-cards';
import type { Session } from '../../src/shared/types';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}
function commit(cwd: string, file: string, content: string): string {
  writeFileSync(join(cwd, file), content);
  git(cwd, ['add', '--', file]);
  git(cwd, ['-c', 'user.name=Branchloom Test', '-c', 'user.email=branchloom-test@example.invalid',
    'commit', '-qm', 'Synthetic dependency']);
  return git(cwd, ['rev-parse', 'HEAD']);
}

/** One card at a time, so that the order of the starts shows what the queue skipped. */
function fixture(continueBlocked: boolean, withIndependent = true) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-queue-git-deps-'));
  roots.push(root);
  const repo = join(root, 'repo');
  mkdirSync(repo);
  git(repo, ['init', '-q']);
  commit(repo, 'README.md', 'synthetic project\n');
  commit(repo, 'package.json', JSON.stringify({ name: 'synthetic-queue-dependencies', version: '1.0.0',
    scripts: { verify: 'node -e "process.exit(0)"' } }));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic', path: repo });
  const columns = store.snapshot(project.id).columns;
  const agent = store.agents()[0]!;
  const templateCard = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Template' });
  const parent = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Parent' });
  const child = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Child' });
  const independent = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Independent' });
  setCardRunDependencies(store, { cardId: child.id, prerequisiteCardIds: [parent.id] });
  if (!withIndependent) store.moveCard({ id: independent.id, columnId: columns[1]!.id, position: 0 });
  setProjectRunCapacity(store, { projectId: project.id, capacity: 1 });
  const template = store.createWorkflow({ projectId: project.id, name: 'Implement', cardIds: [templateCard.id],
    steps: [{ id: 'execute', columnId: columns[2]!.id, agentId: agent.id, requireApproval: false, useWorktree: true }] });
  if (continueBlocked) store.setQueueContinueBlocked({ projectId: project.id, enabled: true });
  const started: Session[] = [];
  const runner = { start: ({ cardId, agentId }: { cardId: string; agentId: string }) => {
    const tree = ensureCardWorktree(store, cardId);
    const session = reserveCardSession(store, { cardId, agentId, worktreePath: tree.path });
    started.push(session);
    return session;
  }, stop: () => undefined } as unknown as SessionRunner;
  const workflows = new WorkflowEngine(store, runner);
  const queue = new ProjectQueueEngine(store, workflows);
  return { store, project, repo, template, parent, child, independent, started, workflows, queue };
}

function finishParent(f: ReturnType<typeof fixture>, notifyQueue = true): string {
  const session = f.started[0]!;
  const worktree = f.store.cardWorktree(f.parent.id)!;
  const sourceHead = commit(worktree.path, 'parent.txt', 'parent result\n');
  f.store.appendOutput(session.id, `Done\n${DONE_MARKER}`);
  const finished = f.store.finishSession(session.id, 'exited', 0);
  f.workflows.onSessionFinished(finished, `Done\n${DONE_MARKER}`);
  if (notifyQueue) f.queue.onSessionFinished(finished);
  return sourceHead;
}

describe('queued Git dependencies', () => {
  it('leaves a dependent card in To Do until its finished predecessor is taken over from the worktree', () => {
    const f = fixture(false, false);
    try {
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id });
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id]);
      const originalHead = git(f.repo, ['rev-parse', 'HEAD']);
      const sourceHead = finishParent(f);
      expect(cardRunGate(f.store, f.child.id).dependencies[0]?.status).toBe('workflow');
      expect(queueMissingCode(f.store, f.child.id, f.template.id)).toHaveLength(1);
      expect(f.store.projectQueue(f.project.id)).toMatchObject({ state: 'running', activeWorkflowId: null, pauseReason: WAITING_FOR_CARDS });
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(originalHead);
      const before = queueStartPreview(f.store, { projectId: f.project.id, templateWorkflowId: f.template.id, durationHours: 1 });
      expect(before.candidates).toEqual([]);
      expect(before.waiting).toEqual({ more: false, cards: [{ id: f.child.id, title: 'Child', waitsFor: [{ title: 'Parent', state: 'result' }] }] });
      const review = reviewCardWorktree(f.store, f.parent.id)!;
      mergeCardWorktree(f.store, { cardId: f.parent.id, previewToken: review.previewToken, confirm: true });
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(sourceHead);
      expect(queueMissingCode(f.store, f.child.id, f.template.id)).toEqual([]);
      const after = queueStartPreview(f.store, { projectId: f.project.id, templateWorkflowId: f.template.id, durationHours: 1 });
      expect(after.candidates.map((card) => card.id)).toEqual([f.child.id]);
      expect(after.waiting).toEqual({ more: false, cards: [] });
      expect(after.token).not.toBe(before.token);
      f.queue.onBoardChanged(f.project.id);
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id, f.child.id]);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);

  it.each([true, false])('takes independent work while leaving the stale-base dependent card unclaimed (blocked cards set aside: %s)', (continueBlocked) => {
    const f = fixture(continueBlocked);
    try {
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id });
      finishParent(f);
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id, f.independent.id]);
      expect(f.store.projectQueue(f.project.id).state).toBe('running');
      expect(f.store.card(f.child.id).columnId).toBe(f.store.snapshot(f.project.id).columns[0]!.id);
      expect(f.store.runnableQueueCandidates(f.project.id)).toEqual([]);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);

  it('does not announce an automatic integration that lacks a human review and passed test', () => {
    const f = fixture(false, false);
    try {
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id });
      finishParent(f);
      expect(f.store.projectQueue(f.project.id)).toMatchObject({ state: 'running', activeWorkflowId: null, pauseReason: WAITING_FOR_CARDS });
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id]);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);

  it('waits for an already approved automatic integration, then starts the dependent card from the new base', async () => {
    const f = fixture(false, false);
    try {
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id });
      const sourceHead = finishParent(f, false);
      enqueueIntegration(f.store, f.parent.id);
      expect(prepareIntegration(f.store, f.parent.id).state).toBe('ready');
      attestIntegrationReview(f.store, { cardId: f.parent.id, confirm: true });
      expect((await runIntegrationTest(f.store, f.parent.id, 30_000)).state).toBe('passed');
      f.queue.onBoardChanged(f.project.id);
      expect(f.store.projectQueue(f.project.id)).toMatchObject({ state: 'running',
        pauseReason: 'Wartet auf automatische Git-Integration des Vorgängers.' });
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id]);
      // No branch has to move for the promise of that takeover to end.
      f.queue.checkWaiting();
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'manual', confirm: true });
      f.queue.checkWaiting();
      expect(f.store.projectQueue(f.project.id)).toMatchObject({ state: 'running', pauseReason: WAITING_FOR_CARDS });
      f.store.db.prepare("UPDATE integration_policies SET mode = 'automatic'").run();
      expect(advanceAutomaticIntegrations(f.store)).toHaveLength(1);
      f.queue.onBoardChanged(f.project.id);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(sourceHead);
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id, f.child.id]);
      expect(git(f.store.cardWorktree(f.child.id)!.path, ['merge-base', 'HEAD', sourceHead])).toBe(sourceHead);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);

  it('holds a legacy queue route without an independent reviewer before unattended integration', async () => {
    const f = fixture(false, false);
    try {
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      expect(f.store.projectQueue(f.project.id).autoIntegrateUnreviewed).toBe(false);
      expect(() => f.store.setQueueAutoIntegrateUnreviewed({ projectId: f.project.id, enabled: true, confirm: true }))
        .toThrow('Approve automatic queue npm tests');
      f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      expect(() => f.store.setQueueAutoIntegrateUnreviewed({ projectId: f.project.id, enabled: true, confirm: false }))
        .toThrow('Explicit unattended integration consent');
      f.store.setQueueAutoIntegrateUnreviewed({ projectId: f.project.id, enabled: true, confirm: true });
      expect(() => queueStartPreview(f.store, { projectId: f.project.id, templateWorkflowId: f.template.id,
        durationHours: 0 })).toThrow('Endzeit');
      expect(() => queueStartPreview(f.store, { projectId: f.project.id, templateWorkflowId: f.template.id,
        durationHours: 0, endAt: new Date(Date.now() + 3_600_000).toISOString() }))
        .toThrow('independent review step');
      expect(() => f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id }))
        .toThrow('Queue-Endzeit');
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id,
        runUntil: new Date(Date.now() + 3_600_000).toISOString() });
      expect(() => f.store.setQueueAutoIntegrateUnreviewed({ projectId: f.project.id, enabled: false, confirm: false }))
        .toThrow('Pause the queue');
      finishParent(f, false);
      enqueueIntegration(f.store, f.parent.id);
      expect(prepareIntegration(f.store, f.parent.id).state).toBe('ready');
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(integrationQueue(f.store, f.project.id)[0]?.reason).toContain('Review this exact prepared Git diff');
      const activation = f.store.db.prepare(`SELECT id FROM queue_activations WHERE project_id = ? AND ended_at IS NULL`)
        .get(f.project.id) as { id: string };
      const policy = f.store.db.prepare('SELECT auto_test_script_hash AS hash FROM project_queues WHERE project_id = ?')
        .get(f.project.id) as { hash: string };
      expect((await runIntegrationTest(f.store, f.parent.id, 30_000, policy.hash, activation.id)).state).toBe('passed');
      expect(() => approveIntegration(f.store, { cardId: f.parent.id, confirm: true })).toThrow('Review this exact prepared Git diff');
      const originalDeadline = f.store.projectQueue(f.project.id).runUntil!;
      const originalHead = git(f.repo, ['rev-parse', 'HEAD']);
      f.store.db.prepare('UPDATE project_queues SET run_until = ? WHERE project_id = ?')
        .run(new Date(Date.parse(originalDeadline) + 3_600_000).toISOString(), f.project.id);
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(originalHead);
      f.store.db.prepare('UPDATE project_queues SET run_until = ? WHERE project_id = ?')
        .run(originalDeadline, f.project.id);
      f.queue.onBoardChanged(f.project.id);
      expect(f.store.projectQueue(f.project.id)).toMatchObject({ state: 'running', pauseReason: WAITING_FOR_CARDS });
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(originalHead);
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id]);
      expect(queueResults(f.store, f.project.id).items.find((item) => item.cardId === f.parent.id)?.agentReview).toBeNull();
      expect(integrationQueue(f.store, f.project.id)[0]?.state).not.toBe('integrated');
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);

  it('revokes unreviewed integration when the queue is paused before the Git write', async () => {
    const f = fixture(false);
    try {
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      f.store.setQueueAutoIntegrateUnreviewed({ projectId: f.project.id, enabled: true, confirm: true });
      const originalHead = git(f.repo, ['rev-parse', 'HEAD']);
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id,
        runUntil: new Date(Date.now() + 3_600_000).toISOString() });
      finishParent(f, false);
      enqueueIntegration(f.store, f.parent.id);
      prepareIntegration(f.store, f.parent.id);
      const activation = f.store.db.prepare(`SELECT id FROM queue_activations WHERE project_id = ? AND ended_at IS NULL`)
        .get(f.project.id) as { id: string };
      const policy = f.store.db.prepare('SELECT auto_test_script_hash AS hash FROM project_queues WHERE project_id = ?')
        .get(f.project.id) as { hash: string };
      expect((await runIntegrationTest(f.store, f.parent.id, 30_000, policy.hash, activation.id)).state).toBe('passed');
      f.queue.setState({ projectId: f.project.id, state: 'paused' });
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(originalHead);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);

  it('does not integrate a tested predecessor with no independent reviewer', async () => {
    const f = fixture(false, false);
    try {
      const route = f.store.createWorkflow({ projectId: f.project.id, name: 'Approved queue route',
        cardIds: f.template.cardIds,
        steps: f.template.steps.map((step) => ({ ...step, id: 'approved-execute', requireApproval: true })) });
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      f.store.setQueueAutoIntegrateUnreviewed({ projectId: f.project.id, enabled: true, confirm: true });
      f.store.setQueueAutoApproveRouteSteps({ projectId: f.project.id, enabled: true, confirm: true });
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: route.id,
        runUntil: new Date(Date.now() + 3_600_000).toISOString() });
      expect(f.store.isStepApproved(f.store.projectQueue(f.project.id).activeWorkflowId!, 0)).toBe(true);
      const sourceHead = finishParent(f);
      await vi.waitFor(() => expect(integrationEvidence(f.store, f.parent.id).test)
        .toMatchObject({ state: 'passed', current: true }), { timeout: 30_000, interval: 100 });
      await vi.waitFor(() => expect(f.store.projectQueue(f.project.id)).toMatchObject({ state: 'running', activeWorkflowId: null, pauseReason: WAITING_FOR_CARDS }));
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id]);
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      f.queue.onBoardChanged(f.project.id);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).not.toBe(sourceHead);
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id]);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);

  it('does not use unattended integration after the reviewed queue deadline', async () => {
    const f = fixture(false);
    try {
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      f.store.setQueueAutoIntegrateUnreviewed({ projectId: f.project.id, enabled: true, confirm: true });
      const originalHead = git(f.repo, ['rev-parse', 'HEAD']);
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id,
        runUntil: new Date(Date.now() + 3_600_000).toISOString() });
      finishParent(f, false);
      enqueueIntegration(f.store, f.parent.id);
      prepareIntegration(f.store, f.parent.id);
      const activation = f.store.db.prepare('SELECT id FROM queue_activations WHERE project_id = ? AND ended_at IS NULL')
        .get(f.project.id) as { id: string };
      const policy = f.store.db.prepare('SELECT auto_test_script_hash AS hash FROM project_queues WHERE project_id = ?')
        .get(f.project.id) as { hash: string };
      expect((await runIntegrationTest(f.store, f.parent.id, 30_000, policy.hash, activation.id)).state).toBe('passed');
      f.store.db.prepare('UPDATE project_queues SET run_until = ? WHERE project_id = ?')
        .run(new Date(Date.now() - 1_000).toISOString(), f.project.id);
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(integrationQueue(f.store, f.project.id)[0]?.reason).toContain('Review this exact prepared Git diff');
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(originalHead);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);

  it('does not treat a malformed stored queue deadline as unattended approval', async () => {
    const f = fixture(false);
    try {
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      f.store.setQueueAutoIntegrateUnreviewed({ projectId: f.project.id, enabled: true, confirm: true });
      const originalHead = git(f.repo, ['rev-parse', 'HEAD']);
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id,
        runUntil: new Date(Date.now() + 3_600_000).toISOString() });
      finishParent(f, false);
      enqueueIntegration(f.store, f.parent.id);
      prepareIntegration(f.store, f.parent.id);
      const activation = f.store.db.prepare('SELECT id FROM queue_activations WHERE project_id = ? AND ended_at IS NULL')
        .get(f.project.id) as { id: string };
      const policy = f.store.db.prepare('SELECT auto_test_script_hash AS hash FROM project_queues WHERE project_id = ?')
        .get(f.project.id) as { hash: string };
      expect((await runIntegrationTest(f.store, f.parent.id, 30_000, policy.hash, activation.id)).state).toBe('passed');
      f.store.db.prepare('UPDATE project_queues SET run_until = ? WHERE project_id = ?')
        .run('not-a-date', f.project.id);
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(integrationQueue(f.store, f.project.id)[0]?.reason).toContain('Review this exact prepared Git diff');
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(originalHead);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);

  it('blocks unattended integration when the exact committed diff fails git diff --check', async () => {
    const f = fixture(false);
    try {
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      f.store.setQueueAutoIntegrateUnreviewed({ projectId: f.project.id, enabled: true, confirm: true });
      const originalHead = git(f.repo, ['rev-parse', 'HEAD']);
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id,
        runUntil: new Date(Date.now() + 3_600_000).toISOString() });
      finishParent(f, false);
      const tree = f.store.cardWorktree(f.parent.id)!;
      commit(tree.path, 'parent.txt', 'parent result with trailing whitespace \n');
      enqueueIntegration(f.store, f.parent.id);
      prepareIntegration(f.store, f.parent.id);
      const activation = f.store.db.prepare('SELECT id FROM queue_activations WHERE project_id = ? AND ended_at IS NULL')
        .get(f.project.id) as { id: string };
      const policy = f.store.db.prepare('SELECT auto_test_script_hash AS hash FROM project_queues WHERE project_id = ?')
        .get(f.project.id) as { hash: string };
      expect((await runIntegrationTest(f.store, f.parent.id, 30_000, policy.hash, activation.id)).state).toBe('passed');
      expect(advanceAutomaticIntegrations(f.store)).toEqual([]);
      expect(integrationQueue(f.store, f.project.id)[0]?.reason).toContain('Review this exact prepared Git diff');
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(originalHead);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);
});

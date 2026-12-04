import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DONE_MARKER, type SessionRunner } from '../../src/main/cli';
import { ensureCardWorktree, mergeCardWorktree, reviewCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview, runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { advanceAutomaticIntegrations, enqueueIntegration, prepareIntegration, setIntegrationPolicy } from '../../src/main/integration-queue';
import { setCardRunDependencies, cardRunGate, reserveCardSession } from '../../src/main/parallel-runs';
import { ProjectQueueEngine } from '../../src/main/queue';
import { queueUnintegratedDependencies } from '../../src/main/queue-git-dependencies';
import { queueStartPreview } from '../../src/main/queue-start-review';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';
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

function fixture(continueBlocked: boolean) {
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
  it('pauses before a dependent card whose finished predecessor is still only in a worktree', () => {
    const f = fixture(false);
    try {
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id });
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id]);
      const originalHead = git(f.repo, ['rev-parse', 'HEAD']);
      const sourceHead = finishParent(f);
      expect(cardRunGate(f.store, f.child.id).dependencies[0]?.status).toBe('workflow');
      expect(queueUnintegratedDependencies(f.store, f.child.id)).toHaveLength(1);
      expect(f.store.projectQueue(f.project.id)).toMatchObject({ state: 'paused', activeWorkflowId: null });
      expect(f.store.projectQueue(f.project.id).pauseReason).toContain('noch nicht im Projektbranch');
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id]);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(originalHead);
      const before = queueStartPreview(f.store, { projectId: f.project.id, templateWorkflowId: f.template.id, durationHours: 0 });
      expect(before.gitDependencyWarning).toContain('noch nicht im Projektbranch');
      const review = reviewCardWorktree(f.store, f.parent.id)!;
      mergeCardWorktree(f.store, { cardId: f.parent.id, previewToken: review.previewToken, confirm: true });
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(sourceHead);
      expect(queueUnintegratedDependencies(f.store, f.child.id)).toEqual([]);
      const after = queueStartPreview(f.store, { projectId: f.project.id, templateWorkflowId: f.template.id, durationHours: 0 });
      expect(after.gitDependencyWarning).toBeNull();
      expect(after.token).not.toBe(before.token);
      f.queue.setState({ projectId: f.project.id, state: 'running' });
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id, f.child.id]);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);

  it('takes independent work while leaving the stale-base dependent card unclaimed', () => {
    const f = fixture(true);
    try {
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id });
      finishParent(f);
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id, f.independent.id]);
      expect(f.store.projectQueue(f.project.id).state).toBe('running');
      expect(f.store.card(f.child.id).columnId).toBe(f.store.snapshot(f.project.id).columns[0]!.id);
      expect(f.store.runnableQueueCandidates(f.project.id)).toEqual([]);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);

  it('does not wait indefinitely when automatic integration lacks a human review and passed test', () => {
    const f = fixture(false);
    try {
      setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      f.queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id });
      finishParent(f);
      expect(f.store.projectQueue(f.project.id)).toMatchObject({ state: 'paused', activeWorkflowId: null });
      expect(f.store.projectQueue(f.project.id).pauseReason).toContain('noch nicht im Projektbranch');
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id]);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);

  it('waits for an already approved automatic integration, then starts the dependent card from the new base', async () => {
    const f = fixture(false);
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
      expect(advanceAutomaticIntegrations(f.store)).toHaveLength(1);
      f.queue.onBoardChanged(f.project.id);
      expect(git(f.repo, ['rev-parse', 'HEAD'])).toBe(sourceHead);
      expect(f.started.map((session) => session.cardId)).toEqual([f.parent.id, f.child.id]);
      expect(git(f.store.cardWorktree(f.child.id)!.path, ['merge-base', 'HEAD', sourceHead])).toBe(sourceHead);
    } finally { f.queue.dispose(); f.store.close(); }
  }, 120_000);
});

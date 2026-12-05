import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { expect, it, vi } from 'vitest';
import { SessionRunner } from '../../src/main/cli';
import { integrationEvidence, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { advanceAutomaticIntegrations, setIntegrationPolicy } from '../../src/main/integration-queue';
import { ProjectQueueEngine } from '../../src/main/queue';
import { queueResults } from '../../src/main/queue-results';
import { queueStartPreview, startReviewedProjectQueue } from '../../src/main/queue-start-review';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';

/** Opt-in acceptance through the real local session runner, with a deterministic disposable CLI. */
it.skipIf(process.env.BRANCHLOOM_RUN_QUEUE_ACCEPTANCE !== '1')('runs a reviewed queue through CLI, npm check and local integration, then stops on failure', async () => {
  const roots: string[] = [];
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
  const makeFixture = (fail: boolean) => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-queue-acceptance-'));
    roots.push(root);
    const repo = join(root, 'repo');
    mkdirSync(repo);
    git(repo, 'init', '-q');
    writeFileSync(join(repo, 'README.md'), 'Disposable synthetic queue acceptance.\n');
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'branchloom-queue-acceptance', version: '1.0.0',
      scripts: { verify: 'node verify.cjs' } }));
    writeFileSync(join(repo, 'verify.cjs'), "const fs = require('node:fs'); if (fs.readFileSync('result.txt', 'utf8') !== 'implemented\\n') process.exit(1);\n");
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Synthetic baseline');
    const originalHead = git(repo, 'rev-parse', 'HEAD');
    const cli = join(root, 'fixture-cli.cjs');
    writeFileSync(cli, `const fs = require('node:fs');
const cp = require('node:child_process');
if (!process.argv[2]?.includes('Implement disposable result')) process.exit(5);
if (process.argv[3] === 'fail') { console.error('Synthetic CLI failure'); process.exit(7); }
fs.writeFileSync('result.txt', 'implemented\\n');
cp.execFileSync('git', ['add', '--', 'result.txt']);
cp.execFileSync('git', ['-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Synthetic implementation']);
console.log('Synthetic implementation finished.');
console.log('[JARVIS_STEP_DONE]');
`);
    const store = new StudioStore(join(root, 'studio.sqlite'));
    const project = store.createProject({ name: 'Disposable acceptance', path: repo });
    const columns = store.snapshot(project.id).columns;
    const agent = store.saveAgent({ name: 'Deterministic local CLI', kind: 'custom', command: process.execPath,
      args: [cli, '{prompt}', fail ? 'fail' : 'success'], model: null, enabled: true });
    const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id,
      title: 'Implement disposable result', description: 'Write the synthetic result file and commit it.' });
    const templateCard = store.createCard({ projectId: project.id, columnId: columns[1]!.id,
      title: 'Route template' });
    const route = store.createWorkflow({ projectId: project.id, name: 'Disposable implementation', cardIds: [templateCard.id],
      steps: [{ id: 'implement', columnId: columns[2]!.id, agentId: agent.id, requireApproval: true, useWorktree: true }] });
    let workflows!: WorkflowEngine;
    let queue!: ProjectQueueEngine;
    const runner = new SessionRunner(store, () => undefined, (session, finalMessage) => {
      workflows.onSessionFinished(session, finalMessage);
      queue.onSessionFinished(session);
    });
    workflows = new WorkflowEngine(store, runner);
    queue = new ProjectQueueEngine(store, workflows);
    return { root, repo, originalHead, store, project, card, route, runner, queue };
  };
  const evidence = (f: ReturnType<typeof makeFixture>, result: string) => {
    const session = f.store.latestSession(f.card.id);
    const report = { result, queue: f.store.projectQueue(f.project.id).state,
      pauseReason: f.store.projectQueue(f.project.id).pauseReason, sessionState: session?.state ?? null,
      exitCode: session?.exitCode ?? null, originalHead: f.originalHead, finalHead: git(f.repo, 'rev-parse', 'HEAD'),
      test: integrationEvidence(f.store, f.card.id).test?.state ?? null,
      integration: queueResults(f.store, f.project.id).items.find((item) => item.cardId === f.card.id)?.integration?.reviewMode ?? null };
    writeFileSync(join(f.root, 'evidence.json'), JSON.stringify(report, null, 2));
    if (process.env.BRANCHLOOM_KEEP_QUEUE_ACCEPTANCE_EVIDENCE === '1') console.log(`Synthetic queue evidence: ${join(f.root, 'evidence.json')}`);
  };
  const start = (f: ReturnType<typeof makeFixture>, allowIntegration: boolean) => {
    setIntegrationTestScript(f.store, { projectId: f.project.id, scriptName: 'verify' });
    f.store.setQueueAutoTest({ projectId: f.project.id, enabled: true, confirm: true });
    f.store.setQueueAutoApproveRouteSteps({ projectId: f.project.id, enabled: true, confirm: true });
    if (allowIntegration) {
      setIntegrationPolicy(f.store, { projectId: f.project.id, mode: 'automatic', confirm: true });
      f.store.setQueueAutoIntegrateUnreviewed({ projectId: f.project.id, enabled: true, confirm: true });
    }
    const endAt = new Date(Date.now() + 5 * 60_000).toISOString();
    const review = queueStartPreview(f.store, { projectId: f.project.id, templateWorkflowId: f.route.id, durationHours: 0, endAt });
    expect(review.candidates).toMatchObject([{ id: f.card.id }]);
    startReviewedProjectQueue(f.store, f.queue, { projectId: f.project.id, state: 'running',
      templateWorkflowId: f.route.id, durationHours: 0, endAt, reviewToken: review.token });
  };
  try {
    const success = makeFixture(false);
    try {
      start(success, true);
      expect(advanceAutomaticIntegrations(success.store)).toEqual([]);
      await vi.waitFor(() => expect(integrationEvidence(success.store, success.card.id).test)
        .toMatchObject({ state: 'passed', current: true }), { timeout: 45_000, interval: 100 });
      const session = success.store.latestSession(success.card.id)!;
      expect(session.state).toBe('exited');
      expect(session.exitCode).toBe(0);
      expect(session.output.trimEnd().endsWith('[JARVIS_STEP_DONE]')).toBe(true);
      const worktree = success.store.cardWorktree(success.card.id)!;
      expect(readFileSync(join(worktree.path, 'result.txt'), 'utf8')).toBe('implemented\n');
      expect(git(success.repo, 'rev-parse', 'HEAD')).toBe(success.originalHead);
      expect(advanceAutomaticIntegrations(success.store)).toMatchObject([{ approvalMode: 'automatic', reviewMode: 'queue-unattended' }]);
      expect(git(success.repo, 'rev-parse', 'HEAD')).toBe(git(worktree.path, 'rev-parse', 'HEAD'));
      expect(readFileSync(join(success.repo, 'result.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('implemented\n');
      evidence(success, 'integrated');
    } finally { success.queue.dispose(); success.runner.dispose(); success.store.close(); }
    const failed = makeFixture(true);
    try {
      start(failed, false);
      await vi.waitFor(() => expect(failed.store.projectQueue(failed.project.id).state).toBe('paused'),
        { timeout: 30_000, interval: 100 });
      expect(failed.store.latestSession(failed.card.id)).toMatchObject({ state: 'failed', exitCode: 7 });
      expect(git(failed.repo, 'rev-parse', 'HEAD')).toBe(failed.originalHead);
      expect(integrationEvidence(failed.store, failed.card.id).test).toBeNull();
      expect(advanceAutomaticIntegrations(failed.store)).toEqual([]);
      evidence(failed, 'paused-after-cli-failure');
    } finally { failed.queue.dispose(); failed.runner.dispose(); failed.store.close(); }
  } finally {
    if (process.env.BRANCHLOOM_KEEP_QUEUE_ACCEPTANCE_EVIDENCE !== '1') {
      for (const root of roots) {
        if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Acceptance root escaped the temp folder.');
        rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    }
  }
}, 120_000);

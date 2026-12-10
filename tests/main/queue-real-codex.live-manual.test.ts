import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { expect, it } from 'vitest';
import { resolveExecutable, SessionRunner } from '../../src/main/cli';
import { integrationEvidence, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { advanceAutomaticIntegrations, setIntegrationPolicy } from '../../src/main/integration-queue';
import { ProjectQueueEngine } from '../../src/main/queue';
import { queueStartPreview, startReviewedProjectQueue } from '../../src/main/queue-start-review';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';

/** Optional real-model acceptance on disposable Git data; never runs in normal CI. */
it.skipIf(process.env.BRANCHLOOM_RUN_QUEUE_REAL_CODEX !== '1')(
  'runs one reviewed queue card through Codex, npm test and local fast-forward integration', async () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-real-queue-'));
    const repo = join(root, 'repo');
    mkdirSync(repo);
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args,
      { cwd, encoding: 'utf8', windowsHide: true }).trim();
    let store: StudioStore | null = null;
    let runner: SessionRunner | null = null;
    let queue: ProjectQueueEngine | null = null;
    try {
      const executable = resolveExecutable('codex');
      if (!executable) throw new Error('Codex CLI unavailable for the opt-in queue acceptance.');
      git(repo, 'init', '-q');
      writeFileSync(join(repo, 'README.md'), 'Synthetic queue acceptance: create one result file only.\n');
      writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'branchloom-real-queue-acceptance',
        version: '1.0.0', scripts: { verify: 'node verify.cjs' } }));
      writeFileSync(join(repo, 'verify.cjs'),
        "const fs = require('node:fs'); if (fs.readFileSync('result.txt', 'utf8') !== 'PINE-982\\n') process.exit(1);\n");
      git(repo, 'add', '.');
      git(repo, '-c', 'user.name=Branchloom Fixture', '-c', 'user.email=fixture@example.invalid',
        'commit', '-qm', 'Synthetic baseline');
      const baseline = git(repo, 'rev-parse', 'HEAD');
      store = new StudioStore(join(root, 'studio.sqlite'));
      const project = store.createProject({ name: 'Disposable Codex queue acceptance', path: repo });
      const columns = store.snapshot(project.id).columns;
      const agent = store.saveAgent({ name: 'Codex real queue acceptance', kind: 'codex',
        command: executable, args: ['--ignore-user-config'], model: null, enabled: true });
      const reviewer = store.saveAgent({ name: 'Codex independent read-only reviewer', kind: 'codex',
        command: executable, args: ['--ignore-user-config'], model: null, enabled: true });
      const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id,
        title: 'Create synthetic result.txt', description: [
          'In this disposable Git repository, create result.txt with exactly PINE-982 followed by a newline.',
          'Commit only result.txt using git -c user.name="Branchloom Fixture" -c user.email="fixture@example.invalid" commit.',
          'Do not change any other file. This is a local acceptance fixture.',
        ].join(' ') });
      const templateCard = store.createCard({ projectId: project.id, columnId: columns[1]!.id,
        title: 'Synthetic route template' });
      const route = store.createWorkflow({ projectId: project.id, name: 'Synthetic real-model route',
        cardIds: [templateCard.id], steps: [{ id: 'implement', columnId: columns[2]!.id,
          agentId: agent.id, requireApproval: true, useWorktree: true },
        { id: 'review', columnId: columns[3]!.id, agentId: reviewer.id,
          requireApproval: true, useWorktree: true, qualityReview: true }] });
      let workflows!: WorkflowEngine;
      let engine!: ProjectQueueEngine;
      runner = new SessionRunner(store, () => undefined, (session, finalMessage) => {
        workflows.onSessionFinished(session, finalMessage);
        engine.onSessionFinished(session);
      });
      workflows = new WorkflowEngine(store, runner);
      engine = new ProjectQueueEngine(store, workflows);
      queue = engine;
      setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
      store.setQueueAutoTest({ projectId: project.id, enabled: true, confirm: true });
      store.setQueueAutoApproveRouteSteps({ projectId: project.id, enabled: true, confirm: true });
      setIntegrationPolicy(store, { projectId: project.id, mode: 'automatic', confirm: true });
      store.setQueueAutoIntegrateUnreviewed({ projectId: project.id, enabled: true, confirm: true });
      const endAt = new Date(Date.now() + 14 * 60_000).toISOString();
      const preview = queueStartPreview(store, { projectId: project.id,
        templateWorkflowId: route.id, durationHours: 0, endAt });
      expect(preview.candidates.map((candidate) => candidate.id)).toEqual([card.id]);
      startReviewedProjectQueue(store, engine, { projectId: project.id, state: 'running',
        templateWorkflowId: route.id, durationHours: 0, endAt, reviewToken: preview.token });
      const deadline = Date.now() + 13 * 60_000;
      while (integrationEvidence(store, card.id).test?.state !== 'passed' && Date.now() < deadline) {
        const current = store.projectQueue(project.id);
        if (current.state === 'paused') {
          const latest = store.latestSession(card.id);
          const raw = latest ? store.db.prepare('SELECT substr(raw_text, -1800) AS tail FROM session_raw_logs WHERE session_id = ?')
            .get(latest.id) as { tail: string } | undefined : undefined;
          throw new Error(`Synthetic Codex queue paused before the test: ${current.pauseReason ?? 'review or workflow needs inspection'}; session ${latest?.state ?? 'none'}/${latest?.exitCode ?? 'none'}; ${raw?.tail ?? latest?.output.slice(-500) ?? ''}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      expect(integrationEvidence(store, card.id).test).toMatchObject({ state: 'passed', current: true });
      const session = store.latestSession(card.id);
      expect(session).toMatchObject({ state: 'exited', exitCode: 0 });
      const worktree = store.cardWorktree(card.id)!;
      expect(readFileSync(join(worktree.path, 'result.txt'), 'utf8')).toBe('PINE-982\n');
      expect(git(repo, 'rev-parse', 'HEAD')).toBe(baseline);
      expect(advanceAutomaticIntegrations(store)).toMatchObject([{
        cardId: card.id, state: 'integrated', approvalMode: 'automatic', reviewMode: 'queue-unattended',
      }]);
      expect(readFileSync(join(repo, 'result.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('PINE-982\n');
      expect(git(repo, 'rev-parse', 'HEAD')).toBe(git(worktree.path, 'rev-parse', 'HEAD'));
    } finally {
      queue?.dispose(); runner?.dispose(); store?.close();
      if (!resolve(root).startsWith(resolve(tmpdir()) + sep))
        throw new Error('Acceptance root escaped the temporary folder.');
      if (process.env.BRANCHLOOM_KEEP_QUEUE_REAL_EVIDENCE === '1') console.info(`Synthetic queue evidence: ${root}`);
      else rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
    }
  }, 15 * 60_000,
);

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { resolveExecutable, SessionRunner } from '../../src/main/cli';
import { StudioStore } from '../../src/main/store';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { workflowRoundResults } from '../../src/main/workflow-round-results';
import { WorkflowEngine } from '../../src/main/workflows';

const live = process.env.JARVIS_STUDIO_LIVE_CODEX === '1' ? it : it.skip;

live('stops after two real profile starts and preserves the pending third task across a restart', async () => {
  const executable = resolveExecutable('codex');
  if (!executable) throw Error('Codex CLI unavailable');
  const root = mkdtempSync(join(tmpdir(), 'branchloom-bounded-'));
  const checkout = join(root, 'sample');
  const db = join(root, 'state.sqlite');
  const store = new StudioStore(db);
  let runner: SessionRunner | undefined;
  let engine: WorkflowEngine | undefined;
  try {
    mkdirSync(checkout);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: checkout, windowsHide: true, encoding: 'utf8' }).trim();
    git('init', '-q');
    git('config', '--local', 'core.hooksPath', join(root, 'no-hooks'));
    const marks = ['SAGE-3418', 'PINE-9024'];
    for (const [i, mark] of marks.entries()) writeFileSync(join(checkout, 'part-' + i + '.txt'), mark);
    git('add', '--', 'part-0.txt', 'part-1.txt');
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'Fixture');
    const before = git('rev-parse', 'HEAD');
    const projectId = store.createProject({ name: 'Budget fixture', path: checkout }).id;
    const columnId = store.snapshot(projectId).columns[2]!.id;
    const profiles = ['First reader', 'Second reader'].map(name => store.saveAgent({
      name, kind: 'codex', role: 'coding', command: executable, args: ['--ignore-user-config'], model: null, enabled: true,
    }));
    const tasks = ['first', 'second', 'last'].map((id, i) => ({
      id, title: 'Inspect ' + id, description: 'Read one local file. Do not edit anything.',
      after: i === 0 ? [] : i === 1 ? ['first'] : ['second'],
      steps: [{ columnId, role: 'coding' as const, agentId: profiles[i % 2]!.id, requireApproval: false,
        instruction: 'Report the exact marker from part-' + i + '.txt. Do not change files.' }],
    }));
    const saved = saveWorkflowPlan(store, { projectId, plan: { name: 'Independent readers', tasks }, previous: null });
    const runId = applyWorkflowPlan(store, { ...saved, requestId: 'live-budget', bindings: tasks.map(t => ({ taskId: t.id, card: null })) });
    runner = new SessionRunner(store, () => undefined, (session, message) => engine!.onSessionFinished(session, message));
    engine = new WorkflowEngine(store, runner, () => true);
    const scope = { projectId, runId };
    const limits = { maxStarts: 2, approveSteps: false, continueIndependent: false,
      endAt: new Date(Date.now() + 300_000).toISOString() };
    const preview = engine.rounds.request({ ...scope, action: 'preview', limits })!;
    expect(preview.tasks).toHaveLength(3);
    expect(store.snapshot(projectId).sessions).toHaveLength(0);
    engine.rounds.request({ ...scope, action: 'start', token: preview.token, confirmed: true });
    const deadline = Date.now() + 255_000;
    while (!store.snapshot(projectId).workflowRound?.endedAt && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 750));
    const status = store.snapshot(projectId).workflowRound!;
    expect(status.reason).toBe('budget');
    expect(status.attempts).toHaveLength(2);
    for (const [i, attempt] of status.attempts.entries()) {
      expect(attempt.completed).toBe(true);
      const session = store.session(attempt.sessionId!);
      expect(session).toMatchObject({ state: 'exited', exitCode: 0, agentId: profiles[i]!.id });
      expect(session.output).toContain(marks[i]);
      expect(readFileSync(join(checkout, 'part-' + i + '.txt'), 'utf8')).toBe(marks[i]);
    }
    const last = preview.tasks[2]!.cardId;
    expect(store.latestSession(last)).toBeNull();
    expect(git('rev-parse', 'HEAD')).toBe(before);
    expect(git('status', '--porcelain')).toBe('');
    engine.rounds.dispose(); engine = undefined;
    runner.dispose(); runner = undefined;
    store.close();
    const reopened = new StudioStore(db);
    try {
      expect(workflowRoundResults(reopened, scope)).toMatchObject({ id: status.id, reason: 'budget', limits });
      expect(reopened.snapshot(projectId).sessions).toHaveLength(2);
      expect(reopened.latestSession(last)).toBeNull();
    } finally { reopened.close(); }
  } finally {
    engine?.rounds.dispose();
    runner?.dispose();
    if (store.db.open) store.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 10, retryDelay: 200 });
  }
}, 290_000);

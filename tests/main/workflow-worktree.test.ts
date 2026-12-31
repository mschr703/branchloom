import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DONE_MARKER, SessionRunner } from '../../src/main/cli';
import { setCardAgentChoice } from '../../src/main/card-agent-choice';
import { StudioStore } from '../../src/main/store';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { WorkflowEngine } from '../../src/main/workflows';
import { globalInboxItems } from '../../src/main/global-inbox';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { reserveCardSession, setCardRunDependencies, setProjectRunCapacity } from '../../src/main/parallel-runs';
import { reviewedWorkflows } from '../../src/main/workflow-card-review';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { recordGitCaptureSettled, recordProcessExited } from '../../src/main/session-finalization';
import { saveCardWork } from '../../src/main/card-work-commit';
import { enqueueIntegration } from '../../src/main/integration-queue';
import { checkPlanCardInputs, requireBatchPlanResult } from '../../src/main/workflow-plan-inputs';
import { boardReviewData } from '../../src/main/board-reviews';
import { takeAway, finishRemoval } from '../../src/main/worktree-removal';

const roots: string[] = [];
afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 300));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
});

function git(cwd: string, args: string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
}

function fixture(withGit = true) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-workflow-worktree-'));
  roots.push(root);
  const repository = join(root, 'repository');
  mkdirSync(repository);
  if (withGit) {
    git(repository, ['init', '-q']);
    writeFileSync(join(repository, 'tracked.txt'), 'original\n');
    git(repository, ['add', 'tracked.txt']);
    git(repository, ['-c', 'user.name=Studio Test', '-c', 'user.email=studio-test@example.invalid', 'commit', '-qm', 'Initial']);
  }
  const dbPath = join(root, 'data', 'studio.sqlite');
  mkdirSync(join(root, 'data'));
  const store = new StudioStore(dbPath);
  const project = store.createProject({ name: 'Synthetic', path: repository });
  const column = store.snapshot(project.id).columns[2]!;
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Synthetic task' });
  const script = join(root, 'agent.cjs');
  writeFileSync(script, 'require("node:fs").writeFileSync("worktree-result.txt", "synthetic"); console.log("[JARVIS_STEP_DONE]");\n');
  const agent = store.saveAgent({ name: 'Synthetic Node', kind: 'custom', command: process.execPath, args: [script], model: null, enabled: true });
  return { root, repository, dbPath, store, project, column, card, agent };
}

async function waitFor(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Der synthetische Workflow endete nicht rechtzeitig.');
}

describe('optional card worktree in workflow steps', () => {
  it.each([true, false])('checks a root task before switching checkouts, then accepts the explicitly integrated result (isolated first=%s)', fromTree => {
    const { store, repository, project, card, column, agent } = fixture();
    try {
      const projectId = project.id;
      const profile = store.saveAgent({ ...agent, role: 'coding', args: ['{prompt}'] });
      const step = (columnId: string, useWorktree: boolean) => ({ columnId, useWorktree, agentId: profile.id,
        role: 'coding' as const, requireApproval: false, instruction: 'Inspect the prior result' });
      const task = { id: 'one', title: 'Independent', description: '', after: [],
        steps: [step(column.id, fromTree), step(card.columnId, !fromTree)] };
      const saved = saveWorkflowPlan(store, { projectId, plan: { name: 'Change checkout', tasks: [task] }, previous: null });
      applyWorkflowPlan(store, { ...saved, requestId: 'mixed', bindings: [{ taskId: task.id, card }] });
      const id = store.snapshot(projectId).workflows[0]!.id;
      const launches: string[] = [];
      const engine = new WorkflowEngine(store, { start(input: { cardId: string; agentId: string; useWorktree: boolean }) {
        const path = input.useWorktree ? ensureCardWorktree(store, card.id).path : undefined;
        const session = reserveCardSession(store, { cardId: input.cardId, agentId: input.agentId, worktreePath: path });
        launches.push(path ?? repository);
        return session;
      } } as unknown as SessionRunner);
      const run = () => engine.setState({ id, state: 'running' });
      const finish = () => {
        const session = store.latestSession(card.id)!;
        store.appendOutput(session.id, DONE_MARKER);
        engine.onSessionFinished(store.finishSession(session.id, 'exited', 0));
      };
      expect(run().state).toBe('running');
      const initial = launches[0]!;
      writeFileSync(join(initial, 'tracked.txt'), 'verified change');
      finish();
      expect(store.workflow(id)).toMatchObject({ state: 'paused', currentStep: 1 });
      expect(store.card(card.id).columnId).toBe(column.id);
      expect(launches).toHaveLength(1);
      expect(() => run()).toThrow('Worktree');
      git(initial, ['-c', 'user.name=Studio Test', '-c', 'user.email=synthetic@example.invalid',
        '-c', 'commit.gpgSign=false', 'commit', '-qam', 'Verified change']);
      if (fromTree) {
        expect(() => run()).toThrow('Worktree');
        expect(readFileSync(join(repository, 'tracked.txt'), 'utf8')).toBe('original\n');
        git(repository, ['merge', '--ff-only', store.cardWorktree(card.id)!.branch]);
      }
      expect(run().state).toBe('running');
      expect(launches).toHaveLength(2);
      expect(launches[1]).not.toBe(initial);
      expect(readFileSync(join(launches[1]!, 'tracked.txt'), 'utf8')).toBe('verified change');
      finish();
      expect(store.workflow(id).state).toBe('done');
    } finally { store.close(); }
  }, 35_000);

  it.each(['direct', 'approval', 'newer', 'intermediate', 'edited', 'clean', 'later-save', 'crlf', 'edited-eol', 'deleted', 'binary', 'sorted', 'reworded'] as const)(
    'allows only the last manual decision on its own current isolated run (%s)', async mode => {
      const { store, repository, project, card, agent } = fixture();
      try {
        const projectId = project.id;
        const columns = store.snapshot(projectId).columns;
        const work = columns.find(c => c.name === 'Executing')!;
        const inspect = columns.find(c => c.name === 'Review')!;
        const writer = store.saveAgent({ ...agent, role: 'coding', args: ['{prompt}'] });
        const build = { columnId: work.id, agentId: writer.id, role: 'coding' as const,
          useWorktree: true, instruction: 'Build one part', requireApproval: false };
        const manual = { columnId: inspect.id, role: null, instruction: 'Check the part', requireApproval: mode === 'approval' };
        const steps = mode === 'intermediate' ? [build, manual, build] : [build, manual];
        const task = { id: 'part', title: 'Part', description: '', after: [], steps };
        const plan = saveWorkflowPlan(store, { projectId, plan: { name: 'Check part', tasks: [task] }, previous: null });
        applyWorkflowPlan(store, { ...plan, requestId: 'inspect', bindings: [{ taskId: task.id, card }] });
        const id = store.snapshot(projectId).workflows[0]!.id;
        let starts = 0;
        const engine = new WorkflowEngine(store, { start() {
          starts++;
          const { path } = ensureCardWorktree(store, card.id);
          const session = reserveCardSession(store, { cardId: card.id, agentId: writer.id, worktreePath: path });
          recordSessionLaunch(store, { sessionId: session.id, agentName: writer.name, agentKind: writer.kind,
            mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
            sources: ['card-text'], promptDelivery: 'argv', git: captureRunGit(path, 'card-worktree') });
          return session;
        } } as unknown as SessionRunner);
        const proceed = () => {
          const flow = reviewedWorkflows(store, projectId, [store.workflow(id)])[0]!;
          return engine.setStateFromView({ id, state: 'running', expected: { state: flow.state, currentStep: flow.currentStep,
            pauseReason: flow.pauseReason, updatedAt: flow.updatedAt, cardStamp: flow.cardReview!.stamp } });
        };
        const crlf = mode === 'crlf' || mode === 'edited-eol';
        if (crlf) git(repository, ['config', 'core.autocrlf', 'true']);
        expect(proceed().state).toBe('running');
        const session = store.latestSession(card.id)!, path = session.worktreePath!;
        const tracked = join(path, 'tracked.txt');
        if (mode === 'deleted') rmSync(tracked);
        else writeFileSync(tracked, crlf ? 'station\r\n' : mode === 'binary' ? Buffer.from([0, 1, 2]) : 'station');
        const committed = ['clean', 'later-save', 'sorted', 'reworded'].includes(mode);
        if (committed) git(path, ['-c', 'user.name=Studio Test', '-c', 'user.email=synthetic@example.invalid',
          '-c', 'commit.gpgSign=false', 'commit', '-qam', 'Station']);
        // The simulated agent writes and exits in the same tick. The Windows file
        // clock can be ahead of Date.now(). Keep the production cutoff strict.
        const stat = statSync(mode === 'deleted' ? path : tracked);
        await waitFor(() => Date.now() > Math.floor(Math.max(stat.ctimeMs, stat.mtimeMs)));
        recordProcessExited(store, session.id, 0);
        const finished = store.finishSession(session.id, 'exited', 0);
        expect(await recordSessionGitResult(store, session.id, path)).toBe(true);
        const proof = () => store.db.prepare('SELECT digest, verified_digest FROM session_run_save_proofs WHERE session_id=?').get(session.id);
        if (mode === 'direct' || mode === 'approval' || mode === 'edited' || crlf || mode === 'deleted')
          expect(proof()).toEqual({ digest: expect.stringMatching(/^[a-f0-9]{64}$/), verified_digest: null });
        recordGitCaptureSettled(store, session.id, true);
        engine.onSessionFinished(finished, DONE_MARKER);

        expect(starts).toBe(1);
        expect(store.workflow(id)).toMatchObject({ state: 'paused', currentStep: 1 });
        if (mode === 'intermediate') {
          expect(store.workflow(id).startError?.message).toContain('Worktree');
          expect(proceed).toThrow('Worktree');
          expect(store.card(card.id).columnId).toBe(work.id);
          return;
        }
        if (mode === 'approval') {
          expect(store.workflow(id).pauseReason).toBe('approval');
          expect(store.card(card.id).columnId).toBe(work.id);
          expect(proceed().pauseReason).toBe('manual');
        }
        expect(store.workflow(id).pauseReason).toBe('manual');
        expect(store.workflowProgress(id, 1)).toMatchObject([{ state: 'manual_wait', sessionId: null }]);
        expect(() => reserveCardSession(store, { cardId: card.id, agentId: writer.id })).toThrow('Worktree');
        if (mode === 'newer') {
          store.db.prepare("INSERT INTO run_reference_access(run_id,member,source_id,withdrawn) VALUES (?,0,'note',1)").run(session.id);
          expect(proceed).toThrow('letzten Lauf');
          store.db.prepare("DELETE FROM run_reference_access WHERE run_id=?").run(session.id);
          // Even a fresh view of the same card may not confirm another session as this step.
          const newer = reserveCardSession(store, { cardId: card.id, agentId: writer.id, worktreePath: path });
          store.finishSession(newer.id, 'exited', 0);
          expect(proceed).toThrow('letzten Lauf');
          expect(store.workflow(id).pauseReason).toBe('manual');
          return;
        }
        if (mode === 'sorted') store.updateCard({ id: card.id, labels: ['station'], priority: 'low', plannedDueDate: '2027-01-15' });
        if (mode === 'reworded') {
          store.updateCard({ id: card.id, description: 'With a second platform' });
          expect(proceed).toThrow('letzten Lauf');
          expect(store.workflowProgress(id, 1)[0]?.state).toBe('manual_wait');
          return;
        }
        if (mode === 'binary' || mode === 'edited-eol') {
          // A person converting the working file after exit is not Git normalizing the index.
          if (mode === 'edited-eol') writeFileSync(tracked, 'station\n');
          expect(saveCardWork(store, { cardId: card.id }).saved).toBe(true);
          if (mode === 'edited-eol') expect(proof()).toMatchObject({ verified_digest: null });
          expect(proceed).toThrow('nicht eindeutig');
          expect(store.workflowProgress(id, 1)[0]?.state).toBe('manual_wait');
          expect(starts).toBe(1);
          return;
        }
        if (mode === 'edited' || mode === 'later-save') {
          // A different file body can have the same path and size. The save still follows this run.
          writeFileSync(join(path, 'tracked.txt'), 'changed');
          expect(proceed).toThrow('offenen Änderungen');
          expect(saveCardWork(store, { cardId: card.id }).saved).toBe(true);
          expect(store.db.prepare('SELECT follows_run FROM session_run_saves WHERE session_id=?').pluck().get(session.id)).toBe(1);
          if (mode === 'edited') expect(proof()).toMatchObject({ verified_digest: null });
          expect(proceed).toThrow('nicht eindeutig');
          expect(store.workflowProgress(id, 1)[0]?.state).toBe('manual_wait');
          expect(starts).toBe(1);
          return;
        }
        if (!committed) {
          expect(proceed).toThrow('offenen Änderungen');
          expect(store.workflowProgress(id, 1)[0]?.state).toBe('manual_wait');
          expect(saveCardWork(store, { cardId: card.id }).saved).toBe(true);
          expect(proof()).toMatchObject({ verified_digest: expect.stringMatching(/^[a-f0-9]{64}$/) });
        }
        if (mode === 'direct') {
          // The card's queue action saves and enqueues it before the human decision.
          expect(enqueueIntegration(store, card.id).state).toBe('queued');
          writeFileSync(join(path, 'another.txt'), 'later edit');
          expect(proceed).toThrow('offenen Änderungen');
          rmSync(join(path, 'another.txt'));
        }
        expect(proceed().state).toBe('done');
        expect(store.workflowProgress(id, 1)).toMatchObject([{ state: 'complete', sessionId: null }]);
        expect(store.latestSession(card.id)?.id).toBe(session.id);
        expect(starts).toBe(1);
        expect(readFileSync(join(repository, 'tracked.txt'), 'utf8')).toBe('original\n');
        if (mode === 'approval') {
          const fromSaved = () => requireBatchPlanResult(store, projectId, card.id, { id: session.id,
            git_head: store.db.prepare('SELECT head FROM session_run_saves WHERE session_id=? ORDER BY rowid DESC LIMIT 1')
              .pluck().get(session.id) as string, open: 0 });
          expect(fromSaved).not.toThrow();
          store.updateCard({ id: card.id, labels: ['station'] });
          expect(fromSaved).not.toThrow();
          writeFileSync(join(path, 'tracked.txt'), 'another change after approval');
          expect(saveCardWork(store, { cardId: card.id }).saved).toBe(true);
          expect(fromSaved).toThrow('nicht eindeutig');
        }
      } finally { store.close(); }
    }, 120_000);

  it('rechecks a cleaned-up predecessor on the current project branch before a dependent launch', async () => {
    const { store, repository, project, card, column, agent } = fixture();
    try {
      const projectId = project.id;
      const writer = store.saveAgent({ ...agent, role: 'coding', args: ['{prompt}'] });
      const step = { columnId: column.id, agentId: writer.id, role: 'coding' as const,
        useWorktree: true, instruction: 'Build a part', requireApproval: false };
      const tasks = ['First', 'Next'].map((title, index) => ({ id: title, title, description: '',
        steps: [step], after: index ? ['First'] : [] }));
      const plan = saveWorkflowPlan(store, { projectId, plan: { name: 'Two parts', tasks }, previous: null });
      applyWorkflowPlan(store, { ...plan, requestId: 'cleanup',
        bindings: [{ taskId: 'First', card }, { taskId: 'Next', card: null }] });
      const flows = store.snapshot(projectId).workflows;
      const first = flows.find(flow => flow.plan?.task === 'First')!;
      const next = flows.find(flow => flow.plan?.task === 'Next')!.cardIds[0]!;
      const { path } = ensureCardWorktree(store, card.id);
      const tree = store.cardWorktree(card.id)!;
      store.setWorkflowState(first.id, 'running');
      store.ensureWorkflowProgress(first.id, 0, [card.id]);
      const run = reserveCardSession(store, { cardId: card.id, agentId: writer.id, worktreePath: path });
      store.beginWorkflowCard(first.id, 0, card.id, run.id);
      recordSessionLaunch(store, { sessionId: run.id, agentName: writer.name, agentKind: writer.kind,
        mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
        sources: ['card-text'], promptDelivery: 'argv', git: captureRunGit(path, 'card-worktree') });
      writeFileSync(join(path, 'tracked.txt'), 'station');
      recordProcessExited(store, run.id, 0);
      store.finishSession(run.id, 'exited', 0);
      expect(await recordSessionGitResult(store, run.id, path)).toBe(true);
      recordGitCaptureSettled(store, run.id, true);
      store.finishWorkflowCard(run.id, true);
      expect(store.advanceWorkflow(first.id).state).toBe('done');
      expect(saveCardWork(store, { cardId: card.id }).saved).toBe(true);
      git(repository, ['merge', '--ff-only', tree.branch]);
      takeAway(store, tree, false);
      expect(finishRemoval(store, tree)).toBe('removed');
      const check = () => checkPlanCardInputs(store, next, true);
      expect(check).not.toThrow();
      git(repository, ['checkout', '-q', '-b', 'earlier-project', 'HEAD^']);
      expect(check).toThrow('Aufräumen');
      expect(() => reserveCardSession(store, { cardId: next, agentId: writer.id })).toThrow('Aufräumen');
      expect(store.latestSession(next)).toBeNull();
      // The old branch name alone cannot vouch for a different tip.
      git(repository, ['branch', '-f', tree.branch, 'HEAD']);
      expect(check).toThrow('Aufräumen');
      expect(existsSync(path)).toBe(false);
    } finally { store.close(); }
  }, 120_000);

  it('uses the same signed evidence for an indirect dependent and its proposed batch source', () => {
    const { store, project, card, column, agent } = fixture(false);
    try {
      const projectId = project.id;
      const writer = store.saveAgent({ ...agent, role: 'coding', args: ['{prompt}'] });
      const step = { columnId: column.id, agentId: writer.id, role: 'coding' as const,
        instruction: 'Produce the agreed result', requireApproval: false };
      const names = ['Station', 'Track', 'Service'];
      const tasks = names.map((title, i) => ({ id: title, title, description: '',
        steps: [step], after: i ? [names[i - 1]!] : [] }));
      const saved = saveWorkflowPlan(store, { projectId, plan: { name: 'Line', tasks }, previous: null });
      applyWorkflowPlan(store, { ...saved, requestId: 'predecessor', bindings:
        tasks.map((task, i) => ({ taskId: task.id, card: i ? null : card })) });
      const flows = store.snapshot(projectId).workflows;
      const task = (title: string) => flows.find(flow => flow.plan?.task === title)!;
      const station = task('Station'), track = task('Track'), service = task('Service');
      const read = () => boardReviewData(store.db, projectId, { action: 'list' }, true, null);
      const assign = boardReviewData(store.db, projectId, { action: 'assign', role: 'qa', required: true,
        revision: read().revision, cardIds: [card.id] }, true, null);
      expect(assign.reviews[0]!.required).toBe(true);
      const sign = () => {
        const { reviews: [item], revision } = read();
        boardReviewData(store.db, projectId, { action: 'sign', id: item!.id, version: item!.version,
          revision, confirmed: true }, true, null);
      };
      const engine = new WorkflowEngine(store, { start(input: { cardId: string; agentId: string }) {
        return reserveCardSession(store, { cardId: input.cardId, agentId: input.agentId });
      } } as unknown as SessionRunner);
      function complete(flow: typeof station) {
        expect(engine.setState({ id: flow.id, state: 'running' }).state).toBe('running');
        const session = store.latestSession(flow.cardIds[0]!)!;
        engine.onSessionFinished(store.finishSession(session.id, 'exited', 0), DONE_MARKER);
        expect(store.workflow(flow.id).state).toBe('done');
      }
      const batch = () => requireBatchPlanResult(store, projectId, card.id, {
        id: store.latestSession(card.id)?.id ?? 'unavailable', git_head: '', open: 0 });
      const start = () => checkPlanCardInputs(store, track.cardIds[0]!, false);
      expect(batch).toThrow('offenen Ablauf');
      complete(station);
      expect(start).toThrow('Pflichtprüfung');
      expect(batch).toThrow('Pflichtprüfung');
      sign();
      expect(start).not.toThrow();
      expect(batch).not.toThrow();
      complete(track);

      // The first task has a new successful, signed result. The pending grandchild
      // still needs the exact station that the approved track was built against.
      const newer = reserveCardSession(store, { cardId: card.id, agentId: writer.id });
      store.finishSession(newer.id, 'exited', 0);
      sign();
      expect(batch).toThrow('aktuellen Abschluss');
      expect(() => checkPlanCardInputs(store, service.cardIds[0]!, false)).toThrow('aktuellen Abschluss');
      // Simulate a historical cancellation. The public setter intentionally
      // does not allow the caller to cancel an open workflow.
      store.db.prepare("UPDATE workflows SET state = 'cancelled' WHERE id = ?").run(service.id);
      expect(batch).not.toThrow();
    } finally { store.close(); }
  });

  it('runs independent cards concurrently in separate worktrees when the step opts in', async () => {
    const { root, repository, dbPath, store, project, column, card, agent } = fixture();
    const second = store.createCard({ projectId: project.id, columnId: card.columnId, title: 'Second task' });
    writeFileSync(join(root, 'agent.cjs'), 'setTimeout(() => { require("node:fs").writeFileSync("worktree-result.txt", "done"); console.log("[JARVIS_STEP_DONE]"); }, 500);\n');
    const flow = store.createWorkflow({ projectId: project.id, name: 'Parallel step', cardIds: [card.id, second.id], steps: [
      { id: 'execute', columnId: column.id, agentId: agent.id, requireApproval: false, useWorktree: true, parallel: true },
    ] });
    // With more than two places Windows starts the second program a moment later.
    setProjectRunCapacity(store, { projectId: project.id, capacity: 2 });
    let engine!: WorkflowEngine;
    const runner = new SessionRunner(store, () => undefined, (session, finalMessage) => engine.onSessionFinished(session, finalMessage));
    engine = new WorkflowEngine(store, runner);
    try {
      engine.setState({ id: flow.id, state: 'running' });
      const live = store.runningSessionsForProject(project.id);
      expect(live).toHaveLength(2);
      expect(new Set(live.map((session) => session.cardId))).toEqual(new Set([card.id, second.id]));
      expect(new Set(live.map((session) => session.worktreePath)).size).toBe(2);
      await waitFor(() => store.workflow(flow.id).state === 'done');
      expect(store.workflowProgress(flow.id, 0).map((row) => row.state)).toEqual(['complete', 'complete']);
      for (const id of [card.id, second.id]) {
        expect(readFileSync(join(store.cardWorktree(id)!.path, 'worktree-result.txt'), 'utf8')).toBe('done');
      }
      expect(existsSync(join(repository, 'worktree-result.txt'))).toBe(false);
    } finally { runner.dispose(); store.close(); }
    const reopened = new StudioStore(dbPath);
    expect(reopened.workflow(flow.id).state).toBe('done');
    expect(reopened.workflow(flow.id).steps[0]?.parallel).toBe(true);
    reopened.close();
  }, 35_000);

  it('keeps a dependent card pending until its predecessor has a verified workflow result', async () => {
    const { root, store, project, column, card, agent } = fixture();
    const dependent = store.createCard({ projectId: project.id, columnId: card.columnId, title: 'Dependent task' });
    store.db.prepare('INSERT INTO card_splits (id, parent_card_id, child_card_id, depends_on_card_id, position, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('dependency-link', card.id, dependent.id, card.id, 1, new Date().toISOString());
    writeFileSync(join(root, 'agent.cjs'), 'setTimeout(() => console.log("[JARVIS_STEP_DONE]"), 250);\n');
    const flow = store.createWorkflow({ projectId: project.id, name: 'Dependency step', cardIds: [card.id, dependent.id], steps: [
      { id: 'execute', columnId: column.id, agentId: agent.id, requireApproval: false, useWorktree: true, parallel: true },
    ] });
    let engine!: WorkflowEngine;
    const runner = new SessionRunner(store, () => undefined, (session, finalMessage) => engine.onSessionFinished(session, finalMessage));
    engine = new WorkflowEngine(store, runner);
    try {
      engine.setState({ id: flow.id, state: 'running' });
      expect(store.runningSessionsForProject(project.id).map((session) => session.cardId)).toEqual([card.id]);
      expect(store.latestSession(dependent.id)).toBeNull();
      await waitFor(() => store.workflow(flow.id).state === 'done');
      expect(store.workflowProgress(flow.id, 0).map((row) => row.state)).toEqual(['complete', 'complete']);
      expect(store.snapshot(project.id).sessions.filter((session) => session.cardId === dependent.id)).toHaveLength(1);
    } finally { runner.dispose(); store.close(); }
  }, 35_000);

  it.each(['board', 'plan after', 'extra board link on a plan task', 'plan from project', 'plan into project', 'direct at manual step'] as const)(
    'waits for the recorded predecessor commit before launching a dependent card (%s)', async mode => {
      const { store, repository, project, card, column, agent } = fixture();
      try {
        const projectId = project.id;
        const manual = mode === 'direct at manual step';
        const sharedFirst = mode === 'plan from project', sharedNext = mode === 'plan into project' || manual;
        const planLink = mode === 'plan after' || sharedFirst || sharedNext;
        const next = store.createCard({ projectId, columnId: card.columnId, title: 'Filter the menu' });
        const writer = store.saveAgent({ ...agent, role: 'coding', args: ['{prompt}'] });
        const step = { columnId: column.id, agentId: writer.id, role: 'coding' as const,
          useWorktree: true, instruction: 'Update the menu', requireApproval: false };
        if (mode === 'board') {
          for (const item of [card, next]) store.createWorkflow({ projectId, name: item.title, cardIds: [item.id],
            steps: [{ id: 'execute', columnId: column.id, agentId: writer.id, useWorktree: true, requireApproval: false }] });
        } else {
          const tasks = [card, next].map((item, i) => ({ id: i ? 'filter' : 'prices', title: item.title, description: '',
            steps: i && manual ? [{ columnId: column.id, role: null, requireApproval: false, instruction: 'Check the menu' }]
              : [{ ...step, useWorktree: i ? !sharedNext : !sharedFirst }], after: i && planLink ? ['prices'] : [] }));
          const plan = saveWorkflowPlan(store, { projectId, plan: { name: 'Menu', tasks }, previous: null });
          applyWorkflowPlan(store, { ...plan, requestId: 'menu', bindings: [{ taskId: 'prices', card }, { taskId: 'filter', card: next }] });
        }
        const launched: string[] = [];
        const engine = new WorkflowEngine(store, { start(input: { cardId: string; agentId: string; useWorktree?: boolean }) {
          launched.push(input.cardId);
          const path = input.useWorktree ? ensureCardWorktree(store, input.cardId).path : repository;
          const run = reserveCardSession(store, { cardId: input.cardId, agentId: input.agentId,
            ...(input.useWorktree && { worktreePath: path }) });
          recordSessionLaunch(store, { sessionId: run.id, agentName: writer.name, agentKind: writer.kind, mode: 'one-shot',
            configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'],
            promptDelivery: 'argv', git: captureRunGit(path, input.useWorktree ? 'card-worktree' : 'project') });
          return run;
        } } as unknown as SessionRunner);
        const start = (cardId: string) => {
          const task = store.snapshot(projectId).workflows.find(flow => flow.cardIds[0] === cardId)!;
          const flow = reviewedWorkflows(store, projectId, [task])[0]!;
          return engine.setStateFromView({ id: flow.id, state: 'running', expected: { state: flow.state, currentStep: flow.currentStep,
            pauseReason: flow.pauseReason, updatedAt: flow.updatedAt, ...(flow.cardReview && { cardStamp: flow.cardReview.stamp }) } });
        };
        const target = sharedNext ? { path: repository } : sharedFirst ? null : ensureCardWorktree(store, next.id);
        const first = start(card.id);
        const session = store.latestSession(card.id)!, tree = sharedFirst ? { path: repository, branch: 'saved-prices' } : store.cardWorktree(card.id)!;
        writeFileSync(join(tree.path, 'tracked.txt'), 'Menu with prices');
        git(tree.path, ['-c', 'user.name=Studio Test', '-c', 'user.email=synthetic@example.invalid',
          '-c', 'commit.gpgSign=false', 'commit', '-qam', 'Prices']);
        recordProcessExited(store, session.id, 0);
        const finished = store.finishSession(session.id, 'exited', 0);
        expect(await recordSessionGitResult(store, session.id, tree.path)).toBe(true);
        recordGitCaptureSettled(store, session.id, true);
        engine.onSessionFinished(finished, DONE_MARKER);
        expect(store.workflow(first.id).state).toBe('done');
        expect(store.db.prepare(`SELECT 1 FROM session_run_git_result g JOIN session_run_evidence e USING(session_id)
          WHERE g.session_id=? AND g.git_dirty=0 AND g.git_head<>e.git_head`).pluck().get(session.id)).toBe(1);
        if (!planLink) {
          const gate = setCardRunDependencies(store, { cardId: next.id, prerequisiteCardIds: [card.id] });
          expect(gate.dependencies).toMatchObject([{ prerequisiteCardId: card.id, status: 'workflow' }]);
        }
        const rewind = mode === 'board' || mode === 'plan after';
        if (sharedFirst) {
          git(repository, ['branch', 'saved-prices']);
          git(repository, ['checkout', '-q', '-b', 'stale-prices', 'HEAD^']);
        } else if (sharedNext) {
          git(repository, ['merge', '--ff-only', tree.branch]);
          writeFileSync(join(repository, 'tracked.txt'), 'original\n');
        } else if (rewind) {
          // Preserve the receipt's commit while recreating the card branch at the shared old tip.
          git(tree.path, ['branch', '-m', 'saved-prices']);
          git(tree.path, ['checkout', '-q', '-b', tree.branch, 'HEAD^']);
          expect(readFileSync(join(tree.path, 'tracked.txt'), 'utf8').trim()).toBe('original');
        }
        if (manual) {
          const later = store.snapshot(projectId).workflows.find(workflow => workflow.cardIds[0] === next.id)!;
          // The person can still inspect the card, but an independent direct start must wait.
          expect(() => checkPlanCardInputs(store, next.id, false, later.id)).not.toThrow();
          const direct = () => reserveCardSession(store, { cardId: next.id, agentId: writer.id });
          expect(direct).toThrow('Zielordner');
          expect(store.latestSession(next.id)).toBeNull();
          git(repository, ['restore', '--', 'tracked.txt']);
          expect(direct().cardId).toBe(next.id);
          return;
        }
        expect(start(next.id).state).toBe('paused');
        expect(launched).toEqual([card.id]);
        expect(store.card(next.id).columnId).toBe(next.columnId);
        expect(store.latestSession(next.id)).toBeNull();
        if (target) expect(readFileSync(join(target.path, 'tracked.txt'), 'utf8').trim()).toBe('original');
        else expect(store.cardWorktree(next.id)).toBeFalsy();

        if (rewind) git(tree.path, ['merge', '--ff-only', 'saved-prices']);
        if (sharedNext) git(repository, ['restore', '--', 'tracked.txt']);
        else for (const path of target ? [repository, target.path] : [repository]) git(path, ['merge', '--ff-only', tree.branch]);
        expect(start(next.id).state).toBe('running');
        expect(launched).toEqual([card.id, next.id]);
        const destination = sharedNext ? repository : store.cardWorktree(next.id)!.path;
        expect(readFileSync(join(destination, 'tracked.txt'), 'utf8')).toBe('Menu with prices');
      } finally { store.close(); }
    }, 60_000);

  it('keeps a linked card in place until the previous result reaches the project checkout', () => {
    const { store, repository, project, card, column, agent } = fixture();
    try {
      const dependent = store.createCard({ projectId: project.id, columnId: card.columnId, title: 'Filter the menu' });
      setCardRunDependencies(store, { cardId: dependent.id, prerequisiteCardIds: [card.id] });
      const id = store.createWorkflow({ projectId: project.id, name: 'Menu', cardIds: [card.id, dependent.id], steps: [
        { id: 'execute', columnId: column.id, agentId: agent.id, requireApproval: false, useWorktree: true, parallel: true },
      ] }).id;
      const launched: string[] = [];
      const engine = new WorkflowEngine(store, { start(input: { cardId: string; agentId: string }) {
        const path = ensureCardWorktree(store, input.cardId).path;
        const session = reserveCardSession(store, { cardId: input.cardId, agentId: input.agentId, worktreePath: path });
        launched.push(path);
        return session;
      } } as unknown as SessionRunner);
      const run = () => engine.setState({ id, state: 'running' });
      expect(run().state).toBe('running');
      expect(launched).toHaveLength(1);
      const stepCards = () => store.snapshot(project.id).workflows.find(flow => flow.id === id)?.stepCards;
      expect(stepCards()).toEqual([
        { cardId: card.id, state: 'running', sessionId: store.latestSession(card.id)!.id },
        { cardId: dependent.id, state: 'pending', sessionId: null },
      ]);
      const first = launched[0]!;
      writeFileSync(join(first, 'tracked.txt'), 'Menu with prices');
      const session = store.latestSession(card.id)!;
      store.appendOutput(session.id, DONE_MARKER);
      engine.onSessionFinished(store.finishSession(session.id, 'exited', 0));
      expect(launched).toHaveLength(1);
      expect(store.workflow(id).state).toBe('paused');
      expect(store.card(dependent.id).columnId).toBe(card.columnId);
      expect(stepCards()).toEqual([
        { cardId: card.id, state: 'complete', sessionId: session.id },
        { cardId: dependent.id, state: 'pending', sessionId: null },
      ]);
      expect(store.latestSession(dependent.id)).toBeNull();
      expect(store.cardWorktree(dependent.id)).toBeFalsy();
      git(first, ['-c', 'user.name=Studio Test', '-c', 'user.email=synthetic@example.invalid',
        '-c', 'commit.gpgSign=false', 'commit', '-qam', 'Prices']);
      expect(run().state).toBe('paused');
      expect(launched).toHaveLength(1);
      git(repository, ['merge', '--ff-only', store.cardWorktree(card.id)!.branch]);
      expect(run().state).toBe('running');
      expect(launched).toHaveLength(2);
      expect(readFileSync(join(launched[1]!, 'tracked.txt'), 'utf8')).toBe('Menu with prices');
    } finally { store.close(); }
  }, 35_000);

  it('waits for the existing checkout of a linked card even after the project has taken over the result', () => {
    const { store, repository, project, card, column, agent } = fixture();
    try {
      const next = store.createCard({ projectId: project.id, columnId: card.columnId, title: 'Filter the menu' });
      setCardRunDependencies(store, { cardId: next.id, prerequisiteCardIds: [card.id] });
      const stale = ensureCardWorktree(store, next.id);
      const before = readFileSync(join(stale.path, 'tracked.txt'), 'utf8');
      const { id } = store.createWorkflow({ projectId: project.id, name: 'Serial menu', cardIds: [card.id, next.id], steps: [
        { id: 'execute', columnId: column.id, agentId: agent.id, requireApproval: false, useWorktree: true },
      ] });
      const launched: string[] = [];
      const engine = new WorkflowEngine(store, { start(input: { cardId: string; agentId: string }) {
        const path = ensureCardWorktree(store, input.cardId).path;
        launched.push(path);
        return reserveCardSession(store, { cardId: input.cardId, agentId: input.agentId, worktreePath: path });
      } } as unknown as SessionRunner);
      const run = () => engine.setState({ id, state: 'running' });
      expect(run().state).toBe('running');
      const first = store.cardWorktree(card.id)!;
      writeFileSync(join(first.path, 'tracked.txt'), 'Menu with prices');
      git(first.path, ['-c', 'user.name=Studio Test', '-c', 'user.email=synthetic@example.invalid',
        '-c', 'commit.gpgSign=false', 'commit', '-qam', 'Prices']);
      const session = store.latestSession(card.id)!;
      store.appendOutput(session.id, DONE_MARKER);
      engine.onSessionFinished(store.finishSession(session.id, 'exited', 0));
      expect(store.workflow(id).state).toBe('paused');

      git(repository, ['merge', '--ff-only', first.branch]);
      expect(readFileSync(join(repository, 'tracked.txt'), 'utf8')).toBe('Menu with prices');
      expect(run().state).toBe('paused');
      expect(launched).toEqual([first.path]);
      expect(store.card(next.id).columnId).toBe(card.columnId);
      expect(store.latestSession(next.id)).toBeNull();
      expect(readFileSync(join(stale.path, 'tracked.txt'), 'utf8')).toBe(before);

      git(stale.path, ['merge', '--ff-only', first.branch]);
      // The branch includes the result, but the file the next agent would read does not.
      const target = join(stale.path, 'tracked.txt');
      expect(readFileSync(target, 'utf8')).toBe('Menu with prices');
      writeFileSync(target, before);
      expect(run().state).toBe('paused');
      expect(launched).toEqual([first.path]);
      expect(store.card(next.id).columnId).toBe(card.columnId);
      expect(store.latestSession(next.id)).toBeNull();
      expect(readFileSync(target, 'utf8')).toBe(before);

      writeFileSync(target, 'Menu with prices');
      expect(run().state).toBe('running');
      expect(launched).toEqual([first.path, stale.path]);
      expect(readFileSync(join(stale.path, 'tracked.txt'), 'utf8')).toBe('Menu with prices');
    } finally { store.close(); }
  }, 35_000);

  it('pauses both parallel sessions and does not replay them after restart', () => {
    const { dbPath, store, project, column, card, agent } = fixture();
    const second = store.createCard({ projectId: project.id, columnId: card.columnId, title: 'Second task' });
    const flow = store.createWorkflow({ projectId: project.id, name: 'Restartable parallel step', cardIds: [card.id, second.id], steps: [
      { id: 'execute', columnId: column.id, agentId: agent.id, requireApproval: false, useWorktree: true, parallel: true },
    ] });
    const fakeRunner = (activeStore: StudioStore) => ({
      start: ({ cardId, agentId }: { cardId: string; agentId: string }) => {
        const worktree = ensureCardWorktree(activeStore, cardId);
        return reserveCardSession(activeStore, { cardId, agentId, worktreePath: worktree.path });
      },
      stop: (sessionId: string) => { activeStore.finishSession(sessionId, 'stopped', null); },
    }) as unknown as SessionRunner;
    const engine = new WorkflowEngine(store, fakeRunner(store));
    engine.setState({ id: flow.id, state: 'running' });
    const firstRuns = store.runningSessionsForProject(project.id).map((session) => session.id);
    expect(firstRuns).toHaveLength(2);
    engine.setState({ id: flow.id, state: 'paused' });
    expect(store.runningSessionsForProject(project.id)).toHaveLength(0);
    expect(store.workflowProgress(flow.id, 0).map((row) => row.state)).toEqual(['needs_review', 'needs_review']);
    store.close();

    const reopened = new StudioStore(dbPath);
    try {
      expect(reopened.workflow(flow.id).state).toBe('paused');
      expect(reopened.snapshot(project.id).sessions).toHaveLength(2);
      const resumed = new WorkflowEngine(reopened, fakeRunner(reopened));
      resumed.setState({ id: flow.id, state: 'running' });
      const newRuns = reopened.runningSessionsForProject(project.id);
      expect(newRuns).toHaveLength(2);
      expect(newRuns.every((session) => !firstRuns.includes(session.id))).toBe(true);
      for (const session of newRuns) {
        reopened.appendOutput(session.id, '[JARVIS_STEP_DONE]\n');
        reopened.finishSession(session.id, 'exited', 0);
        resumed.onSessionFinished(reopened.session(session.id));
      }
      expect(reopened.workflow(flow.id).state).toBe('done');
      expect(reopened.snapshot(project.id).sessions).toHaveLength(4);
    } finally { reopened.close(); }
  }, 35_000);

  it('runs a workflow agent in the persisted card worktree and leaves the project checkout unchanged', async () => {
    const { repository, dbPath, store, project, column, card, agent } = fixture();
    const flow = store.createWorkflow({ projectId: project.id, name: 'Isolated step', cardIds: [card.id], steps: [
      { id: 'execute', columnId: column.id, agentId: agent.id, requireApproval: false, useWorktree: true },
    ] });
    expect(store.workflow(flow.id).steps[0]?.useWorktree).toBe(true);
    let engine!: WorkflowEngine;
    const runner = new SessionRunner(store, () => undefined, (session, finalMessage) => engine.onSessionFinished(session, finalMessage));
    engine = new WorkflowEngine(store, runner);
    try {
      engine.setState({ id: flow.id, state: 'running' });
      await waitFor(() => store.workflow(flow.id).state === 'done');
      const session = store.snapshot(project.id).sessions.find((item) => item.cardId === card.id)!;
      expect(session.state).toBe('exited');
      expect(session.exitCode).toBe(0);
      expect(session.worktreePath).toBe(store.cardWorktree(card.id)?.path);
      expect(readFileSync(join(session.worktreePath!, 'worktree-result.txt'), 'utf8')).toBe('synthetic');
      expect(existsSync(join(repository, 'worktree-result.txt'))).toBe(false);
    } finally { runner.dispose(); store.close(); }
    const reopened = new StudioStore(dbPath);
    expect(reopened.workflow(flow.id).steps[0]?.useWorktree).toBe(true);
    expect(reopened.workflow(flow.id).state).toBe('done');
    expect(reopened.snapshot(project.id).sessions[0]?.worktreePath).toBe(reopened.cardWorktree(card.id)?.path);
    reopened.close();
  }, 30_000);

  it('keeps old steps on the project checkout and rejects invalid or agentless worktree choices', async () => {
    const { repository, store, project, column, card, agent } = fixture(false);
    expect(() => store.createWorkflow({ projectId: project.id, name: 'Invalid', cardIds: [card.id], steps: [
      { id: 'invalid', columnId: column.id, agentId: agent.id, requireApproval: false, useWorktree: 'yes' as unknown as boolean },
    ] })).toThrow('Ja/Nein');
    expect(() => store.createWorkflow({ projectId: project.id, name: 'Manual', cardIds: [card.id], steps: [
      { id: 'manual', columnId: column.id, agentId: null, requireApproval: false, useWorktree: true },
    ] })).toThrow('manueller Schritt');
    expect(() => store.createWorkflow({ projectId: project.id, name: 'Parallel without worktree', cardIds: [card.id], steps: [
      { id: 'parallel', columnId: column.id, agentId: agent.id, requireApproval: false, parallel: true },
    ] })).toThrow('Karten-Worktrees');
    const flow = store.createWorkflow({ projectId: project.id, name: 'Legacy default', cardIds: [card.id], steps: [
      { id: 'execute', columnId: column.id, agentId: agent.id, requireApproval: false },
    ] });
    expect(store.workflow(flow.id).steps[0]?.useWorktree).toBe(false);
    let engine!: WorkflowEngine;
    const runner = new SessionRunner(store, () => undefined, (session, finalMessage) => engine.onSessionFinished(session, finalMessage));
    engine = new WorkflowEngine(store, runner);
    try {
      engine.setState({ id: flow.id, state: 'running' });
      await waitFor(() => store.workflow(flow.id).state === 'done');
      expect(store.snapshot(project.id).sessions[0]?.worktreePath).toBeNull();
      expect(readFileSync(join(repository, 'worktree-result.txt'), 'utf8')).toBe('synthetic');
      expect(store.cardWorktree(card.id)).toBeNull();
    } finally { runner.dispose(); store.close(); }
  }, 30_000);

  it.each(['step', 'card', 'parallel'] as const)('leaves the board untouched when the actual %s program is unavailable', mode => {
    const { repository, store, project, card, column, agent } = fixture(mode === 'parallel');
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    try {
      const absent = store.saveAgent({ name: 'Missing writer', kind: 'custom', command: join(repository, 'absent-writer.exe'),
        args: ['{prompt}'], model: null, enabled: true });
      const stepAgent = mode === 'card' ? agent : absent;
      const second = store.createCard({ projectId: project.id, columnId: card.columnId, title: 'Preview' });
      if (mode === 'card') {
        store.updateColumn({ id: column.id, agentId: agent.id });
        setCardAgentChoice(store, { projectId: project.id, cardId: card.id, choice: { agentId: absent.id, model: null, effort: null } });
      }
      const id = store.createWorkflow({ projectId: project.id, name: 'Check the program', cardIds: [card.id, second.id],
        steps: [{ id: 'run', columnId: column.id, agentId: stepAgent.id, requireApproval: false,
          useWorktree: mode === 'parallel', parallel: mode === 'parallel' }] }).id;
      const engine = new WorkflowEngine(store, runner);
      for (let attempt = 0; attempt < 2; attempt++) {
        engine.setState({ id, state: 'running' });
        const saved = store.workflow(id);
        expect(saved).toMatchObject({ state: 'paused', currentStep: 0 });
        for (const task of [card, second]) {
          expect(store.card(task.id).columnId).toBe(task.columnId);
          expect(store.latestSession(task.id)).toBeNull();
          expect(store.cardWorktree(task.id)).toBeNull();
        }
        expect(saved.startError?.message).toContain('Programm für „Missing writer“');
        expect(saved.startError?.message).not.toContain(repository);
      }
    } finally { runner.dispose(); store.close(); }
  }, 35_000);

  it('keeps parallel cards in their columns when there is no project commit to copy', () => {
    const { repository, store, project, card, column, agent } = fixture(false);
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    try {
      const second = store.createCard({ projectId: project.id, columnId: card.columnId, title: 'Preview' });
      const id = store.createWorkflow({ projectId: project.id, name: 'Parallel tasks', cardIds: [card.id, second.id],
        steps: [{ id: 'run', columnId: column.id, agentId: agent.id, requireApproval: false, useWorktree: true, parallel: true }] }).id;
      const engine = new WorkflowEngine(store, runner);
      const check = () => {
        expect(() => engine.setState({ id, state: 'running' })).toThrow();
        expect(store.workflow(id)).toMatchObject({ state: 'paused', currentStep: 0 });
        for (const task of [card, second]) {
          expect(store.card(task.id).columnId).toBe(task.columnId);
          expect(store.latestSession(task.id)).toBeNull();
          expect(store.cardWorktree(task.id)).toBeNull();
        }
      };
      check();
      expect(existsSync(join(repository, '.git'))).toBe(false);
      git(repository, ['init', '-q']);
      check();
    } finally { runner.dispose(); store.close(); }
  }, 35_000);

  it('persists a prelaunch Git error for review, then clears it only after a deliberate successful resume', async () => {
    const { repository, dbPath, store, project, column, card, agent } = fixture(false);
    const template = store.createWorkflow({ projectId: project.id, name: 'Queue route', cardIds: [card.id], steps: [
      { id: 'execute', columnId: column.id, agentId: agent.id, requireApproval: false, useWorktree: true },
    ] });
    const cloneCard = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Queued card' });
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id, activeWorkflowId: null, pauseReason: null });
    const cloned = store.claimQueueCard(project.id, cloneCard.id, template.id);
    expect(cloned.steps[0]?.useWorktree).toBe(true);
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    const engine = new WorkflowEngine(store, runner);
    try {
      expect(() => engine.setState({ id: cloned.id, state: 'running' })).toThrow('Git-Repository');
      expect(store.workflow(cloned.id).state).toBe('paused');
      expect(store.workflow(cloned.id).startError?.message).toContain('Git-Repository');
      expect(globalInboxItems(store, { query: 'Git-Repository' }).items.some((item) => item.sourceId === cloned.id && item.detail.includes('Workflow-Start fehlgeschlagen'))).toBe(true);
      expect(store.card(cloneCard.id).columnId).toBe(cloneCard.columnId);
      expect(store.latestSession(cloneCard.id)).toBeNull();
      expect(store.cardWorktree(cloneCard.id)).toBeNull();
    } finally { runner.dispose(); store.close(); }
    const reopened = new StudioStore(dbPath);
    expect(reopened.workflow(cloned.id).startError?.message).toContain('Git-Repository');
    expect(reopened.card(cloneCard.id).columnId).toBe(cloneCard.columnId);
    git(repository, ['init', '-q']);
    writeFileSync(join(repository, 'tracked.txt'), 'original\n');
    git(repository, ['add', 'tracked.txt']);
    git(repository, ['-c', 'user.name=Studio Test', '-c', 'user.email=studio-test@example.invalid', 'commit', '-qm', 'Initial']);
    let resumedEngine!: WorkflowEngine;
    const resumedRunner = new SessionRunner(reopened, () => undefined, (session, finalMessage) => resumedEngine.onSessionFinished(session, finalMessage));
    resumedEngine = new WorkflowEngine(reopened, resumedRunner);
    try {
      resumedEngine.setState({ id: cloned.id, state: 'running' });
      await waitFor(() => reopened.workflow(cloned.id).state === 'done');
      expect(reopened.workflow(cloned.id).startError).toBeUndefined();
      expect(reopened.snapshot(project.id).sessions.find((item) => item.cardId === cloneCard.id)?.worktreePath).toBe(reopened.cardWorktree(cloneCard.id)?.path);
    } finally { resumedRunner.dispose(); reopened.close(); }
  }, 30_000);
});

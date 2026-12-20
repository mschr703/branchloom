import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { WorkflowPlanStep } from '../../src/shared/workflow-plan';
import type { WorkflowRoundLimits } from '../../src/shared/workflow-round';
import { StudioStore } from '../../src/main/store';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { WorkflowEngine } from '../../src/main/workflows';
import { DONE_MARKER, type SessionRunner } from '../../src/main/cli';
import { CommandTerminalRunner } from '../../src/main/command-terminal';
import { SessionRecoveryMonitor } from '../../src/main/session-recovery';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { setProjectRunPause } from '../../src/main/project-pause';
import { ProjectQueueEngine } from '../../src/main/queue';
import * as git from '../../src/main/git-worktree';
import { teamRunGate, TEAM_RUN_BLOCKED } from '../../src/main/team-run-gate';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function setup(mode: 'normal' | 'manual' | 'approval' = 'normal') {
  const root = mkdtempSync(join(tmpdir(), 'workflow-round-'));
  const file = join(root, 'test.sqlite');
  const store = new StudioStore(file);
  const projectId = store.createProject({ name: 'Local', path: root }).id;
  const [, work, check] = store.snapshot(projectId).columns;
  const agent = store.saveAgent({ name: 'Build', kind: 'custom', command: 'synthetic', args: ['--task={prompt}', 'private-arg'],
    enabled: true, role: 'coding', model: null });
  const build: WorkflowPlanStep = { columnId: work!.id, role: 'coding', agentId: agent.id,
    requireApproval: false, instruction: 'Build a sample' };
  const review: WorkflowPlanStep = mode === 'manual'
    ? { columnId: check!.id, role: null, requireApproval: false, instruction: 'Check the sample' }
    : { ...build, columnId: check!.id, requireApproval: true, instruction: 'Review the sample' };
  const task = (id: string, after: string[], steps: WorkflowPlanStep[] = [build]) =>
    ({ id, title: id, description: 'Sample', after, steps });
  const tasks = [task('plan', [], [mode === 'approval' ? review : build, review]),
    task('logic', ['plan']), task('hud', ['plan']), task('join', ['logic', 'hud'])];
  const saved = saveWorkflowPlan(store, { projectId, plan: { name: 'Game', tasks }, previous: null });
  const runId = applyWorkflowPlan(store, { ...saved, requestId: 'run', bindings: tasks.map(item => ({ taskId: item.id, card: null })) });
  const flow = (name: string) => store.snapshot(projectId).workflows.find(item => item.plan?.task === name)!;
  const card = (name: string) => flow(name).cardIds[0]!;
  const start = vi.fn((input: Parameters<SessionRunner['start']>[0]) => {
    input.beforeRoundSpawn!();
    return reserveCardSession(store, { cardId: input.cardId, agentId: input.agentId! });
  });
  const engine = new WorkflowEngine(store, { start } as unknown as SessionRunner);
  const status = () => store.snapshot(projectId).workflowRound!;
  const scope = { projectId, runId };
  const preview = (options: Partial<WorkflowRoundLimits> = {}) => engine.rounds.request({
    ...scope, action: 'preview', limits: { approveSteps: true, continueIndependent: false,
      endAt: new Date(Date.now() + 60_000).toISOString(), maxStarts: 5, ...options },
  })!;
  const confirm = (token = preview().token) => engine.rounds.request({ ...scope, action: 'start', token, confirmed: true });
  const finish = (marker = DONE_MARKER) => {
    const active = store.activeSessionForProject(projectId)!;
    store.appendOutput(active.id, marker);
    const stopped = store.finishSession(active.id, 'exited', 0);
    engine.onSessionFinished(stopped);
    return stopped;
  };
  onTestFinished(() => {
    if (store.db.open) { engine.rounds.dispose(); store.close(); }
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return { store, engine, file, agent, projectId, scope, status, flow, card, preview, confirm, finish, start };
}

describe('explicit local workflow rounds', () => {
  it('runs two steps and a fork and join serially, never treating a round grant as manual approval', () => {
    const f = setup();
    const preview = f.preview();
    expect(preview.tasks.map(item => item.title)).toEqual(['plan', 'logic', 'hud', 'join']);
    expect(JSON.stringify(preview)).not.toContain('private-arg');
    expect(f.start).not.toHaveBeenCalled();
    f.confirm(preview.token);
    expect(f.status().attempts).toHaveLength(1);
    const first = f.finish();
    f.engine.onSessionFinished(first);
    expect(f.status().attempts).toHaveLength(2);
    expect(f.store.isStepApproved(f.flow('plan').id, 1)).toBe(false);
    f.finish();
    expect(f.flow('logic').state).toBe('running');
    f.finish();
    expect(f.flow('join').state).toBe('draft');
    f.finish();
    expect(f.flow('join').state).toBe('running');
    f.finish();
    expect(f.status().reason).toBe('complete');
    expect(f.status().attempts.map(item => item.approved)).toEqual([false, true, false, false, false]);
    expect(f.status().attempts.every(row => row.completed && row.sessionId)).toBe(true);
    expect(f.start).toHaveBeenCalledTimes(5);
    expect(() => f.confirm(preview.token)).toThrow();
  });

  it('validates limits and rejects a changed review, stale stop, other workflow and competing queue', () => {
    const f = setup();
    expect(() => f.preview({ maxStarts: 101 })).toThrow();
    expect(() => f.preview({ maxStarts: 1.5 })).toThrow();
    expect(() => f.preview({ endAt: new Date(Date.now() + 86_405_000).toISOString() })).toThrow();
    const token = f.preview().token;
    f.store.updateCard({ id: f.card('hud'), title: 'Edited' });
    expect(() => f.confirm(token)).toThrow();
    expect(f.start).not.toHaveBeenCalled();
    f.confirm();
    expect(() => f.engine.rounds.request({ ...f.scope, action: 'stop', activationId: 'stale' })).toThrow();
    expect(() => f.engine.setState({ id: f.flow('logic').id, state: 'running' })).toThrow(/Arbeitsrunde/);
    expect(() => new ProjectQueueEngine(f.store, f.engine).setState({ projectId: f.projectId, state: 'running' })).toThrow(/Arbeitsrunde/);
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it('charges failed starts, reports the blocker and never retries automatically', () => {
    const f = setup();
    f.start.mockImplementationOnce(() => { throw new Error('launcher unavailable'); });
    f.confirm();
    expect(f.status()).toMatchObject({ reason: 'blocked', attempts: [{ sessionId: null }] });
    expect(f.flow('plan').startError?.message).toContain('launcher unavailable');
    expect(f.preview().tasks.every(task => !task.steps.length)).toBe(true);
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it('enforces the cap inside a card and checks expiry again immediately before spawning', () => {
    const f = setup();
    f.confirm(f.preview({ maxStarts: 1 }).token);
    f.finish();
    expect(f.status().reason).toBe('budget');
    expect(f.flow('plan')).toMatchObject({ state: 'paused', currentStep: 1 });
    expect(f.start).toHaveBeenCalledTimes(1);
    const g = setup();
    vi.useFakeTimers();
    const spawn = vi.fn();
    g.start.mockImplementationOnce(input => {
      vi.setSystemTime(new Date(Date.now() + 70_000));
      input.beforeRoundSpawn!();
      spawn();
      throw new Error('unexpected');
    });
    g.confirm();
    expect(spawn).not.toHaveBeenCalled();
    expect(g.status().reason).toBe('expired');
  });

  it.each(['stop', 'offline', 'pause', 'deadline'] as const)('leaves the live process alone on %s and ignores a late exit', action => {
    vi.useFakeTimers();
    const f = setup();
    f.confirm(f.preview({ continueIndependent: true }).token);
    if (action === 'stop') f.engine.rounds.request({ ...f.scope, action, activationId: f.status().id });
    if (action === 'pause') setProjectRunPause(f.store, { projectId: f.projectId, paused: true });
    if (action === 'offline') new SessionRecoveryMonitor(f.store, () => false, () => true, vi.fn()).poll();
    if (action === 'deadline') vi.advanceTimersByTime(60_001);
    expect(f.store.activeSessionForProject(f.projectId)).toBeTruthy();
    expect(f.status().endedAt).toBeTruthy();
    f.finish();
    expect(f.flow('plan').state).toBe('paused');
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('pauses an automatic route when its current card was completed (reopened=%s)', reopened => {
    vi.useFakeTimers();
    const f = setup();
    f.confirm();
    const id = f.card('plan');
    f.store.setCardCompleted({ id, completed: true });
    if (reopened) f.store.setCardCompleted({ id, completed: false });
    f.finish();
    expect(f.start).toHaveBeenCalledTimes(1);
    expect(f.flow('plan')).toMatchObject({ state: 'paused', currentStep: 0 });
    expect(f.status()).toMatchObject({ reason: 'blocked', attempts: [{ completed: false }] });
    expect(f.flow('logic').state).toBe('draft');
  });

  it('rejects a stale completion at the final authorization boundary before process spawn', () => {
    const f = setup();
    const spawn = vi.fn();
    f.start.mockImplementationOnce(input => {
      f.store.setCardCompleted({ id: input.cardId, completed: true });
      input.beforeRoundSpawn!();
      spawn();
      throw new Error('unexpected');
    });
    f.confirm();
    expect(spawn).not.toHaveBeenCalled();
    expect(f.status().reason).toBe('changed');
  });

  it('revokes an unused preview on pause even after immediate resume, without blocking a fresh approval', () => {
    vi.useFakeTimers();
    const f = setup();
    const token = f.preview().token;
    setProjectRunPause(f.store, { projectId: f.projectId, paused: true });
    setProjectRunPause(f.store, { projectId: f.projectId, paused: false });
    expect(() => f.confirm(token)).toThrow();
    expect(f.start).not.toHaveBeenCalled();
    f.confirm();
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it('never restores preview permission from a previous app lifetime', () => {
    const f = setup();
    const token = f.preview().token;
    f.store.close();
    const reopened = new StudioStore(f.file);
    try {
      const engine = new WorkflowEngine(reopened, { start: f.start } as unknown as SessionRunner);
      expect(() => engine.rounds.request({ ...f.scope, action: 'start', token, confirmed: true })).toThrow();
      expect(f.start).not.toHaveBeenCalled();
      expect(reopened.snapshot(f.projectId).workflowRound).toBeUndefined();
    } finally { reopened.close(); }
  });

  it('blocks command terminals before resolving any checkout while a round owns the project', () => {
    const f = setup();
    f.confirm();
    const spawn = vi.fn();
    const runner = new CommandTerminalRunner(f.store, vi.fn(), spawn);
    for (const cardId of [undefined, f.card('logic')]) {
      expect(() => runner.start({ projectId: f.projectId, cardId, shell: 'cmd' })).toThrow(/Arbeitsrunde/);
    }
    expect(spawn).not.toHaveBeenCalled();
    expect(f.store.commandTerminals(f.projectId)).toHaveLength(0);
    expect(f.status().endedAt).toBeNull();
  });

  it('preserves interrupted evidence across restart without a launch grant', () => {
    vi.useFakeTimers();
    const f = setup();
    f.confirm();
    f.store.close();
    const reopened = new StudioStore(f.file);
    try {
      const snapshot = reopened.snapshot(f.projectId);
      expect(snapshot.workflowRound).toMatchObject({ reason: 'restart', attempts: [{ completed: null }] });
      expect(snapshot.workflows.some(item => item.state === 'running')).toBe(false);
      expect(snapshot.interruptedSessions).toHaveLength(1);
    } finally { reopened.close(); }
  });

  it('leaves manual steps, declined approvals and haltpoints for the user', () => {
    const f = setup('manual');
    expect(f.preview().tasks[0]?.boundary).toBe('manual');
    f.confirm();
    f.finish();
    expect(f.flow('plan').pauseReason).toBe('manual');
    expect(f.status().reason).toBe('blocked');
    const g = setup('approval');
    const blocked = g.preview({ approveSteps: false });
    expect(blocked.tasks[0]?.boundary).toBe('approval');
    expect(() => g.confirm(blocked.token)).toThrow();
    g.engine.setStepHaltpoint({ id: g.flow('plan').id, afterStepIndex: 0 });
    g.confirm();
    g.finish();
    expect(g.flow('plan').pauseReason).toBe('haltpoint');
    expect(g.start).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('continues independent work only with opt in (%s) and blocks the join on an unanswered question', allow => {
    const f = setup();
    f.confirm(f.preview({ continueIndependent: allow }).token);
    f.finish();
    f.finish();
    const active = f.store.activeSessionForProject(f.projectId)!;
    f.store.db.prepare(`INSERT INTO agent_questions
      (id, project_id, card_id, session_id, request_id, card_revision, question, asked_at)
      VALUES ('q', ?, ?, ?, 'req', 0, 'Confirm?', ?)`).run(f.projectId, active.cardId, active.id, new Date().toISOString());
    f.finish();
    expect(f.flow('logic').startError?.message).toContain('Rückfrage');
    expect(f.flow('hud').state).toBe(allow ? 'running' : 'draft');
    if (allow) f.finish();
    expect(f.flow('join').state).toBe('draft');
    expect(f.status().reason).toBe('blocked');
  });

  it('does not trust an outdated finished branch or a changed profile between launches', () => {
    const f = setup();
    f.confirm();
    f.finish();
    f.finish();
    f.finish();
    f.store.updateCard({ id: f.card('logic'), description: 'Now changed' });
    f.finish();
    expect(f.status().reason).toBe('blocked');
    expect(f.flow('join').startError?.message).toContain('Abschluss');
    expect(() => f.engine.setState({ id: f.flow('join').id, state: 'running' })).toThrow('Abschluss');
    expect(() => reserveCardSession(f.store, { cardId: f.card('join'), agentId: f.agent.id })).toThrow('Abschluss');
    expect(() => teamRunGate(f.store, f.projectId, f.card('join'))).toThrow(TEAM_RUN_BLOCKED);
    expect(f.start).toHaveBeenCalledTimes(4);
    const g = setup();
    g.confirm();
    const active = g.store.activeSessionForProject(g.projectId)!;
    g.store.appendOutput(active.id, DONE_MARKER);
    const exited = g.store.finishSession(active.id, 'exited', 0);
    g.store.saveAgent({ ...g.agent, args: ['different={prompt}'] });
    g.engine.onSessionFinished(exited);
    expect(g.flow('plan').state).toBe('paused');
    expect(g.start).toHaveBeenCalledTimes(1);
  });

  it('rechecks the shared ancestor just before spawning the join, even after both branches passed', () => {
    const f = setup();
    f.confirm();
    f.finish();
    f.finish();
    f.finish();
    const spawned = vi.fn();
    f.start.mockImplementationOnce(input => {
      f.store.updateCard({ id: f.card('plan'), description: 'Revised during checkout preparation' });
      input.beforeRoundSpawn!();
      spawned();
      throw new Error('unexpected');
    });
    f.finish();
    expect(spawned).not.toHaveBeenCalled();
    expect(f.flow('join').state).toBe('paused');
    expect(f.flow('join').startError?.message).toContain('Abschluss');
    expect(f.status().reason).toBe('changed');
    expect(f.store.latestSession(f.card('join'))).toBeNull();
  });

  it('rejects a damaged receipt and retains stop information without granting any subsequent steps', () => {
    const f = setup();
    f.confirm();
    f.store.db.prepare("UPDATE workflow_rounds SET limits_json = 'broken'").run();
    expect(f.status().limits).toBeNull();
    f.finish();
    expect(f.status().reason).toBe('changed');
    expect(f.flow('plan').state).toBe('paused');
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it('never retries a paused step when a fresh round starts and does not inherit approval after a safe pause', () => {
    const f = setup('approval');
    f.confirm();
    setProjectRunPause(f.store, { projectId: f.projectId, paused: true });
    f.finish();
    setProjectRunPause(f.store, { projectId: f.projectId, paused: false });
    expect(f.preview().tasks.every(task => !task.steps.length)).toBe(true);
    f.engine.setState({ id: f.flow('plan').id, state: 'running' });
    expect(f.flow('plan')).toMatchObject({ state: 'paused', currentStep: 1, pauseReason: 'approval' });
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it('does not advance from a modified task or count an exit without the final marker', () => {
    const f = setup();
    f.confirm();
    f.store.updateCard({ id: f.card('plan'), title: 'Edited while running' });
    f.finish();
    expect(f.status().attempts[0]?.completed).toBe(false);
    expect(f.start).toHaveBeenCalledTimes(1);
    const g = setup();
    g.confirm();
    g.finish('work is blocked');
    expect(g.status().attempts[0]?.completed).toBe(false);
    expect(g.start).toHaveBeenCalledTimes(1);
  });

  it('waits for separated Git results instead of integrating them or starting a join on stale code', () => {
    const f = setup();
    f.confirm();
    f.finish();
    f.finish();
    f.finish();
    const left = f.card('logic');
    vi.spyOn(git, 'reviewCardWorktree').mockImplementation((_store, id) => id === left
      ? { ahead: 1, sourceStatus: [] } as NonNullable<ReturnType<typeof git.reviewCardWorktree>> : null);
    const merge = vi.spyOn(git, 'mergeCardWorktree');
    f.finish();
    expect(f.flow('join').startError?.message).toContain('Worktree');
    expect(f.status().reason).toBe('blocked');
    const step = f.flow('join');
    const before = f.store.card(f.card('join')).columnId;
    const run = () => f.engine.setState({ id: step.id, state: 'running' });
    expect(run).toThrow('Worktree');
    expect(f.store.card(f.card('join')).columnId).toBe(before);
    expect(f.start).toHaveBeenCalledTimes(4);
    // Once the owner has integrated the work, one explicit retry can proceed.
    vi.mocked(git.reviewCardWorktree).mockReturnValue(null);
    f.start.mockImplementationOnce(input => reserveCardSession(f.store, { cardId: input.cardId, agentId: input.agentId! }));
    expect(run().state).toBe('running');
    expect(f.store.card(f.card('join')).columnId).toBe(step.steps[0]!.columnId);
    f.finish();
    expect(f.flow('join').state).toBe('done');
    expect(merge).not.toHaveBeenCalled();
    expect(f.start).toHaveBeenCalledTimes(5);
  });
});

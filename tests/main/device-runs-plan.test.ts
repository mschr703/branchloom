import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { SessionRunner } from '../../src/main/cli';
import { setDeviceRunLimit } from '../../src/main/device-runs';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { ProjectQueueEngine } from '../../src/main/queue';
import { StudioStore } from '../../src/main/store';
import { reviewedWorkflows } from '../../src/main/workflow-card-review';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { WorkflowEngine } from '../../src/main/workflows';

afterEach(() => { vi.useRealTimers(); });

/** One synthetic plan project and one other project whose run holds the only slot. */
function busyDevice() {
  const root = mkdtempSync(join(tmpdir(), 'device-runs-plan-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const projectId = store.createProject({ name: 'Plan', path: root }).id;
  const columns = store.snapshot(projectId).columns;
  const agent = store.saveAgent({ name: 'Build', kind: 'custom', command: 'synthetic', args: ['--task={prompt}'],
    enabled: true, role: 'coding', model: null });
  const saved = saveWorkflowPlan(store, { projectId, previous: null, plan: { name: 'Game', tasks: [{ id: 'only', title: 'Only', description: 'Sample',
    after: [], steps: [{ columnId: columns[1]!.id, role: 'coding', agentId: agent.id, requireApproval: false, instruction: 'Build a sample' }] }] } });
  const runId = applyWorkflowPlan(store, { ...saved, requestId: 'run', bindings: [{ taskId: 'only', card: null }] });
  const other = join(root, 'other');
  mkdirSync(other);
  const second = store.createProject({ name: 'Other', path: other }).id;
  const blocker = reserveCardSession(store, { agentId: agent.id, cardId: store.createCard({ projectId: second,
    columnId: store.snapshot(second).columns[0]!.id, title: 'Occupies the slot' }).id });
  setDeviceRunLimit(store.db, 1);
  const start = vi.fn((input: Parameters<SessionRunner['start']>[0]) => {
    input.beforeRoundSpawn?.();
    const session = reserveCardSession(store, { cardId: input.cardId, agentId: input.agentId! });
    input.beforePlanSpawn?.(session.id);
    return session;
  });
  const engine = new WorkflowEngine(store, { start } as unknown as SessionRunner);
  const queue = new ProjectQueueEngine(store, engine);
  const flow = () => store.snapshot(projectId).workflows[0]!;
  const free = () => { store.finishSession(blocker.id, 'exited', 0); queue.resumeWaiting(); };
  onTestFinished(() => { engine.rounds.dispose(); queue.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  return { store, engine, start, flow, free, scope: { projectId, runId } };
}

function startRound(f: ReturnType<typeof busyDevice>) {
  const preview = f.engine.rounds.request({ ...f.scope, action: 'preview', limits: { approveSteps: true, continueIndependent: false,
    endAt: new Date(Date.now() + 60_000).toISOString(), maxStarts: 5 } })!;
  f.engine.rounds.request({ ...f.scope, action: 'start', token: preview.token, confirmed: true });
}

describe('an approved start that has to wait for a slot', () => {
  it('begins inside its approved time once the slot is free', () => {
    const f = busyDevice();
    startRound(f);
    expect(f.start).not.toHaveBeenCalled();
    expect(f.flow().state).toBe('running');
    f.free();
    expect(f.start).toHaveBeenCalledOnce();
  });

  it('does not begin after the approved time has ended', () => {
    vi.useFakeTimers();
    const f = busyDevice();
    startRound(f);
    vi.advanceTimersByTime(61_000);
    f.free();
    expect(f.start).not.toHaveBeenCalled();
    expect(f.flow().state).toBe('paused');
  });

  it.each([['paused', { title: 'Another task' }], ['running', { labels: ['soon'], priority: 'low' as const }]])('asks for a new check only when the reviewed work changed in the meantime (%s, %j)', (state, edit) => {
    const f = busyDevice();
    const shown = reviewedWorkflows(f.store, f.scope.projectId, [f.flow()])[0]!;
    f.engine.setStateFromView({ id: shown.id, state: 'running', expected: { state: shown.state, currentStep: shown.currentStep,
      pauseReason: shown.pauseReason, updatedAt: shown.updatedAt, cardStamp: shown.cardReview!.stamp } });
    expect(f.flow().state).toBe('running');
    f.store.updateCard({ id: shown.cardIds[0]!, ...edit });
    f.free();
    expect(f.start).toHaveBeenCalledTimes(state === 'running' ? 1 : 0);
    expect(f.flow().state).toBe(state);
    if (state === 'paused') expect(f.flow().startError?.message).toContain('Kartenstand hat sich geändert');
  });
});

describe('a real local process', () => {
  it('offers its slot only after a requested stop has really ended it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'device-runs-process-'));
    const store = new StudioStore(join(root, 'test.sqlite'));
    const agent = store.saveAgent({ name: 'Synthetic', kind: 'custom', command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'], model: null, enabled: true });
    const released: string[] = [];
    const states: string[] = [];
    const runner = new SessionRunner(store, () => undefined, () => undefined, null, null, async () => true, null, undefined, id => {
      released.push(id);
      states.push(runner.hasLiveProcess(id) ? 'live' : 'ended');
      queue.resumeWaiting();
    });
    const engine = new WorkflowEngine(store, runner);
    const queue = new ProjectQueueEngine(store, engine);
    onTestFinished(() => { runner.dispose(); queue.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
    const flows = ['one', 'two'].map(name => {
      const path = join(root, name);
      mkdirSync(path);
      const projectId = store.createProject({ name, path }).id;
      const columnId = store.snapshot(projectId).columns[0]!.id;
      const card = store.createCard({ projectId, columnId, title: name });
      return store.createWorkflow({ projectId, name, cardIds: [card.id], steps: [{ id: 's', columnId, agentId: agent.id, requireApproval: false }] });
    });
    setDeviceRunLimit(store.db, 1);
    for (const flow of flows) engine.setState({ id: flow.id, state: 'running' });
    const first = store.latestSession(flows[0]!.cardIds[0]!)!;
    expect(store.latestSession(flows[1]!.cardIds[0]!)).toBeNull();
    runner.stop(first.id);
    expect(store.latestSession(flows[1]!.cardIds[0]!)).toBeNull();
    await vi.waitFor(() => expect(store.latestSession(flows[1]!.cardIds[0]!)?.state).toBe('running'), { timeout: 8_000 });
    expect(released).toEqual([first.id]);
    expect(states).toEqual(['ended']);
  }, 15_000);

  it('starts nothing with an agent that was switched off while its route waited', async () => {
    const root = mkdtempSync(join(tmpdir(), 'device-runs-revoked-'));
    const store = new StudioStore(join(root, 'test.sqlite'));
    const runner = new SessionRunner(store, () => undefined, () => undefined, null, null, async () => true, null, undefined, () => queue.resumeWaiting());
    const engine = new WorkflowEngine(store, runner);
    const queue = new ProjectQueueEngine(store, engine);
    onTestFinished(() => { runner.dispose(); queue.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
    const [active, revoked, next] = ['active', 'revoked', 'next'].map(name => {
      const agent = store.saveAgent({ name, kind: 'custom', command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], model: null, enabled: true });
      const path = join(root, name);
      mkdirSync(path);
      const projectId = store.createProject({ name, path }).id;
      const columnId = store.snapshot(projectId).columns[0]!.id;
      const card = store.createCard({ projectId, columnId, title: name });
      return { agent, card, flow: store.createWorkflow({ projectId, name, cardIds: [card.id], steps: [{ id: 's', columnId, agentId: agent.id, requireApproval: false }] }) };
    });
    setDeviceRunLimit(store.db, 1);
    for (const { flow } of [active!, revoked!, next!]) engine.setState({ id: flow.id, state: 'running' });
    store.saveAgent({ ...revoked!.agent, enabled: false });
    runner.stop(store.latestSession(active!.card.id)!.id);
    await vi.waitFor(() => expect(store.latestSession(next!.card.id)?.state).toBe('running'), { timeout: 8_000 });
    expect(store.latestSession(revoked!.card.id)).toBeNull();
    expect(store.workflow(revoked!.flow.id)).toMatchObject({ state: 'paused', startError: { message: expect.stringContaining('„revoked“ ist deaktiviert') } });
  }, 15_000);
});

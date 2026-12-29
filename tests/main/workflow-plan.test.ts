import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { applyWorkflowPlan, deleteWorkflowPlan, discardWorkflowPlanRun, saveWorkflowPlan, workflowPlans } from '../../src/main/workflow-plan';
import { queueStartPreview } from '../../src/main/queue-start-review';
import { reviewedWorkflows } from '../../src/main/workflow-card-review';
import { createCardCriterion, updateCardCriterion } from '../../src/main/card-acceptance';
import { WorkflowEngine } from '../../src/main/workflows';
import { DONE_MARKER, type CardStart, type SessionRunner } from '../../src/main/cli';
import { cardStartParts, composeStart } from '../../src/main/start-package';
import { cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { validateWorkflowPlan, workflowPlanLevels, type WorkflowPlan, type WorkflowPlanStep } from '../../src/shared/workflow-plan';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });
function setup(useWorktree = true) {
  const root = mkdtempSync(join(tmpdir(), 'workflow-plan-'));
  const file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  cleanups.push(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const projectId = store.createProject({ name: 'Local', path: root }).id;
  const [todo, working, testing] = store.snapshot(projectId).columns;
  const agent = store.saveAgent({ name: 'Build', kind: 'custom', command: 'synthetic', args: ['--task={prompt}'], enabled: true, role: 'coding', model: null });
  const manual: WorkflowPlanStep = { columnId: testing!.id, role: null, requireApproval: false, instruction: 'Check the result' };
  const automated: WorkflowPlanStep = { columnId: working!.id, role: 'coding', agentId: agent.id, requireApproval: true, instruction: 'Build the sample', useWorktree };
  const task = (id: string, after: string[], steps = [manual]) => ({ id, after, title: id, description: 'Sample', steps });
  const plan: WorkflowPlan = { name: 'Release', tasks: [
    task('setup', [], [automated, manual]), task('A', ['setup']), task('B', ['setup']), task('review', ['A', 'B']), task('docs', []),
  ] };
  const saved = saveWorkflowPlan(store, { projectId, plan, previous: null });
  const input = { ...saved, requestId: 'run', bindings: plan.tasks.map(item => ({ taskId: item.id, card: null })) };
  const flow = (task: string) => store.snapshot(projectId).workflows.find(item => item.plan?.task === task)!;
  return { store, root, projectId, todo: todo!, testing: testing!, agent, plan, saved, input, flow,
    reopen: () => { store.close(); store = new StudioStore(file); return store; } };
}

describe('local workflow card review', () => {
  function prepare(automatic = false) {
    const f = setup();
    if (automatic) {
      const task = f.plan.tasks[0]!;
      const first = task.steps[0]!;
      const saved = saveWorkflowPlan(f.store, { projectId: f.projectId, previous: null, plan: { name: 'Two agent stages',
        tasks: [{ ...task, steps: [first, { ...first, columnId: f.testing.id, requireApproval: false }] }] } });
      applyWorkflowPlan(f.store, { ...saved, requestId: 'stages', bindings: [{ taskId: task.id, card: null }] });
    } else applyWorkflowPlan(f.store, f.input);
    const spawn = vi.fn();
    const start = vi.fn((input: Parameters<SessionRunner['start']>[0]) => {
      const session = reserveCardSession(f.store, { cardId: input.cardId, agentId: input.agentId! });
      try { input.beforePlanSpawn!(session.id); }
      catch (reason) { f.store.finishSession(session.id, 'failed', null); throw reason; }
      spawn();
      return session;
    });
    const engine = new WorkflowEngine(f.store, { start } as unknown as SessionRunner);
    function request(task: string) {
      const [flow] = reviewedWorkflows(f.store, f.projectId, [f.flow(task)]);
      expect(flow?.cardReview).toBeTruthy();
      return { id: flow!.id, state: 'running' as const, expected: { state: flow!.state, currentStep: flow!.currentStep,
        pauseReason: flow!.pauseReason, updatedAt: flow!.updatedAt, cardStamp: flow!.cardReview!.stamp } };
    }
    return { ...f, engine, request, start, spawn };
  }

  it('rejects missing, cross-card and stale approvals without moving a card or granting a step', () => {
    const f = prepare();
    const original = f.request('setup'), other = f.request('docs');
    const cardId = f.flow('setup').cardIds[0]!;
    expect(() => f.engine.setStateFromView({ id: original.id, state: 'running' })).toThrow('Kartenstand');
    expect(() => f.engine.setStateFromView({ ...original, expected: { ...original.expected, cardStamp: other.expected.cardStamp } })).toThrow('Kartenstand');
    f.store.updateCard({ id: cardId, description: 'Revised' });
    expect(() => f.engine.setStateFromView(original)).toThrow('Kartenstand');
    expect(f.engine.setStateFromView(f.request('setup')).pauseReason).toBe('approval');
    const paused = f.request('setup');
    f.store.updateCard({ id: cardId, description: 'Another change' });
    f.store.updateCard({ id: cardId, description: 'Revised' });
    expect(() => f.engine.setStateFromView(paused)).toThrow('Kartenstand');
    expect(f.store.isStepApproved(original.id, 0)).toBe(false);
    expect(f.store.card(cardId).columnId).toBe(f.todo.id);
    expect(f.start).not.toHaveBeenCalled();
    expect(f.engine.setStateFromView(f.request('setup')).state).toBe('running');
    expect(f.spawn).toHaveBeenCalledTimes(1);
    expect(f.start.mock.calls[0]![0]).toMatchObject({ cardId, stage: { number: 1 } });
  });

  it('binds manual confirmation to the visible criteria, movement and completion history even after undo', () => {
    const f = prepare();
    const cardId = f.flow('docs').cardIds[0]!;
    expect(f.engine.setStateFromView(f.request('docs')).pauseReason).toBe('manual');
    const before = f.request('docs');
    const [criterion] = createCardCriterion(f.store, { cardId, text: 'Verify settings' });
    expect(() => f.engine.setStateFromView(before)).toThrow('Kartenstand');
    const revised = f.request('docs');
    updateCardCriterion(f.store, { cardId, criterionId: criterion!.id, text: 'Verify again' });
    expect(() => f.engine.setStateFromView(revised)).toThrow('Kartenstand');
    const moved = f.request('docs');
    f.store.moveCard({ id: cardId, columnId: f.todo.id });
    f.store.moveCard({ id: cardId, columnId: f.testing.id });
    expect(() => f.engine.setStateFromView(moved)).toThrow('Kartenstand');
    const completed = f.request('docs');
    f.store.setCardCompleted({ id: cardId, completed: true });
    f.store.setCardCompleted({ id: cardId, completed: false });
    expect(() => f.engine.setStateFromView(completed)).toThrow('Kartenstand');
    expect(f.store.workflowProgress(before.id, 0)[0]?.state).toBe('manual_wait');
    expect(f.store.db.prepare('SELECT * FROM workflow_plan_manual_results').all()).toEqual([]);
    const current = reviewedWorkflows(f.store, f.projectId, [f.flow('docs')])[0]!;
    expect(current.cardReview?.criteria).toEqual(['Verify again']);
    expect(f.engine.setStateFromView(f.request('docs')).state).toBe('done');
    expect(f.start).not.toHaveBeenCalled();
  });

  it.each([true, false])('keeps the reviewed card through automatic follow-up (edited=%s)', edited => {
    const f = prepare(true);
    f.engine.setStateFromView(f.request('setup'));
    f.engine.setStateFromView(f.request('setup'));
    const session = f.start.mock.results[0]!.value;
    if (edited) {
      f.store.updateCard({ id: session.cardId, title: 'Edited while working' });
      f.store.updateCard({ id: session.cardId, title: 'setup' });
    }
    f.store.appendOutput(session.id, DONE_MARKER);
    f.engine.onSessionFinished(f.store.finishSession(session.id, 'exited', 0));
    expect(f.spawn).toHaveBeenCalledTimes(edited ? 1 : 2);
    expect(f.flow('setup').state).toBe(edited ? 'paused' : 'running');
    expect(f.flow('setup').currentStep).toBe(edited ? 0 : 1);
    expect(f.store.card(session.cardId).columnId === f.testing.id).toBe(!edited);
  });

  it('cancels a late spawn after a revision change and requires a fresh approval', () => {
    const f = prepare();
    f.engine.setStateFromView(f.request('setup'));
    const approved = f.request('setup');
    f.start.mockImplementationOnce(input => {
      const session = reserveCardSession(f.store, { cardId: input.cardId, agentId: input.agentId! });
      f.store.updateCard({ id: input.cardId, description: 'Changed during preparation' });
      try { input.beforePlanSpawn!(session.id); }
      catch (reason) { f.store.finishSession(session.id, 'failed', null); throw reason; }
      f.spawn();
      return session;
    });
    expect(() => f.engine.setStateFromView(approved)).toThrow('Kartenstand');
    expect(f.store.isStepApproved(approved.id, 0)).toBe(false);
    expect(f.flow('setup').pauseReason).toBe('approval');
    expect(f.spawn).not.toHaveBeenCalled();
    expect(f.engine.setStateFromView(f.request('setup')).state).toBe('running');
    expect(f.spawn).toHaveBeenCalledTimes(1);
  });
});

describe('reusable project workflows', () => {
  it('requires the requested isolated checkout before offering the final manual step', () => {
    const f = setup();
    applyWorkflowPlan(f.store, f.input);
    const start = vi.fn(({ cardId, agentId }: { cardId: string; agentId: string }) =>
      reserveCardSession(f.store, { cardId, agentId })); // Deliberately missing the requested worktree.
    const engine = new WorkflowEngine(f.store, { start } as unknown as SessionRunner);
    const run = () => engine.setState({ id: f.flow('setup').id, state: 'running' });
    expect(run().pauseReason).toBe('approval');
    expect(run().state).toBe('running');
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ useWorktree: true, agentId: f.agent.id }));
    const session = start.mock.results[0]!.value;
    engine.onSessionFinished(f.store.finishSession(session.id, 'exited', 0), DONE_MARKER);
    expect(f.flow('setup').pauseReason).not.toBe('manual');
    expect(f.flow('setup').startError?.message).toContain('Worktree');
    expect(run).toThrow('Worktree');
    expect(cardRunGate(f.store, f.flow('A').cardIds[0]!).canStart).toBe(false);
  });

  it('protects applied routes, waits for entire branches, survives a restart and asks for every task start', () => {
    const f = setup(false);
    expect(f.store.snapshot(f.projectId).workflows).toHaveLength(0);
    expect(workflowPlanLevels(f.plan.tasks).map(level => level.map(task => task.id))).toEqual([['setup', 'docs'], ['A', 'B'], ['review']]);
    applyWorkflowPlan(f.store, f.input);
    expect(f.store.snapshot(f.projectId).sessions).toHaveLength(0);
    expect(f.store.queueCandidates(f.projectId)).toHaveLength(0);
    const store = f.reopen();
    expect(workflowPlans(store, f.projectId)).toEqual([f.saved]);
    const start = vi.fn(({ cardId, agentId }: { cardId: string; agentId: string }) => reserveCardSession(store, { cardId, agentId }));
    const engine = new WorkflowEngine(store, { start } as unknown as SessionRunner);
    const run = (task: string) => engine.setState({ id: f.flow(task).id, state: 'running' });
    const first = f.flow('setup');
    expect(first.plan?.instructions).toEqual(['Build the sample', 'Check the result']);
    expect(() => store.deleteDraftWorkflow(first.id)).toThrow();
    expect(() => store.updateDraftWorkflow({ ...first, name: 'Changed' })).toThrow();
    expect(() => queueStartPreview(store, { projectId: f.projectId, templateWorkflowId: first.id, durationHours: 1 })).toThrow('standalone');
    expect(() => run('A')).toThrow('setup');
    expect(() => setCardRunDependencies(store, { cardId: first.cardIds[0]!, prerequisiteCardIds: f.flow('review').cardIds })).toThrow('Zyklus');
    expect(run('setup').pauseReason).toBe('approval');
    expect(() => engine.setState({ id: first.id, state: 'running', expected: first })).toThrow('changed');
    expect(start).not.toHaveBeenCalled();
    expect(run('setup').state).toBe('running');
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ agentId: f.agent.id, useWorktree: false, stage: expect.objectContaining({ instruction: 'Build the sample' }) }));
    const session = start.mock.results[0]!.value;
    store.appendOutput(session.id, DONE_MARKER);
    engine.onSessionFinished(store.finishSession(session.id, 'exited', 0));
    expect(f.flow('setup').pauseReason).toBe('manual');
    expect(store.card(first.cardIds[0]!).columnId).toBe(f.testing.id);
    expect(cardRunGate(store, f.flow('A').cardIds[0]!).canStart).toBe(false);
    expect(() => run('B')).toThrow('setup');
    expect(run('docs').pauseReason).toBe('manual');
    expect(run('setup').state).toBe('done');
    expect(cardRunGate(store, f.flow('A').cardIds[0]!).canStart).toBe(true);
    expect(f.flow('A').state).toBe('draft');
    expect(run('A').pauseReason).toBe('manual');
    expect(run('B').pauseReason).toBe('manual');
    expect(run('A').state).toBe('done');
    expect(() => run('review')).toThrow('B');
    expect(run('B').state).toBe('done');
    expect(f.flow('review').state).toBe('draft');
    expect(run('review').pauseReason).toBe('manual');
    expect(() => discardWorkflowPlanRun(store, { projectId: f.projectId, runId: 'run' })).toThrow();
    expect(f.flow('review').plan?.after).toHaveLength(2);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('reuses an existing card verbatim and keeps applied runs independent of later edits and deletion', () => {
    const { store, projectId, testing, input, saved, plan, flow } = setup();
    const card = store.createCard({ projectId, title: 'Existing task', columnId: testing.id });
    applyWorkflowPlan(store, { ...input, bindings: input.bindings.map(row => row.taskId === 'A' ? { ...row, card } : row) });
    expect(store.card(card.id)).toEqual(card);
    expect(flow('A').cardIds).toEqual([card.id]);
    expect(store.snapshot(projectId).cards).toHaveLength(5);
    expect(() => applyWorkflowPlan(store, input)).toThrow();
    const revised = saveWorkflowPlan(store, { projectId, previous: saved, plan: { ...plan, name: 'Another release' } });
    expect(() => saveWorkflowPlan(store, { projectId, previous: saved, plan })).toThrow();
    expect(() => applyWorkflowPlan(store, { ...input, requestId: 'again' })).toThrow();
    expect(() => deleteWorkflowPlan(store, saved)).toThrow();
    applyWorkflowPlan(store, { ...input, ...revised, requestId: 'again' });
    deleteWorkflowPlan(store, revised);
    expect(workflowPlans(store, projectId)).toHaveLength(0);
    expect(store.snapshot(projectId).workflows).toHaveLength(10);
    discardWorkflowPlanRun(store, { projectId, runId: 'again' });
    expect(flow('A').plan?.name).toBe('Release');
    expect(store.snapshot(projectId).cards).toHaveLength(10);
    expect(store.snapshot(projectId).workflows).toHaveLength(5);
  });

  it('rejects cycles, dangling links, malformed settings, and foreign columns before saving', () => {
    const { store, projectId, root, plan } = setup();
    const [first, second] = plan.tasks;
    for (const after of [['A'], ['gone'], ['docs', 'docs'], ['setup']]) {
      expect(() => validateWorkflowPlan({ ...plan, tasks: [{ ...first, after }, ...plan.tasks.slice(1)] })).toThrow();
    }
    const other = join(root, 'other');
    mkdirSync(other);
    const foreign = store.createProject({ name: 'Other', path: other });
    const columnId = store.snapshot(foreign.id).columns[0]!.id;
    for (const patch of [{ columnId }, { requireApproval: 'false' }, { role: 'testing' }, { useWorktree: true }, { agentId: 'missing' }]) {
      expect(() => saveWorkflowPlan(store, { projectId, previous: null, plan: { ...plan, tasks: [
        { ...second!, after: [], steps: [{ ...second!.steps[0]!, ...patch } as WorkflowPlanStep] },
      ] } })).toThrow();
    }
    expect(workflowPlans(store, projectId)).toHaveLength(1);
    expect(workflowPlans(store, foreign.id)).toEqual([]);
  });

  it('rolls back every card and route after late binding or graph failures', () => {
    const { store, projectId, todo, input, agent } = setup();
    const first = store.createCard({ projectId, title: 'Existing first', columnId: todo.id });
    const last = store.createCard({ projectId, title: 'Existing last', columnId: todo.id });
    setCardRunDependencies(store, { cardId: first.id, prerequisiteCardIds: [last.id] });
    for (const card of [last, first, { ...last, updatedAt: 'stale' }]) {
      expect(() => applyWorkflowPlan(store, { ...input, bindings: input.bindings.map(row =>
        row.taskId === 'setup' ? { ...row, card: first } : row.taskId === 'review' ? { ...row, card } : row) })).toThrow();
      expect(store.snapshot(projectId).workflows).toHaveLength(0);
      expect(store.snapshot(projectId).cards).toHaveLength(2);
    }
    store.saveAgent({ ...agent, enabled: false });
    expect(() => applyWorkflowPlan(store, input)).toThrow();
  });
});

it('validates a combined board and workflow cycle even in reverse author order', () => {
  const { store, projectId, todo, plan } = setup();
  const create = (title: string) => store.createCard({ title, projectId, columnId: todo.id });
  const a = create('A'), b = create('B');
  setCardRunDependencies(store, { cardId: a.id, prerequisiteCardIds: [b.id] });
  const task = (id: string, after: string[]) => ({ ...plan.tasks[1]!, id, after });
  const saved = saveWorkflowPlan(store, { previous: null, projectId, plan: { name: 'Reverse entry order',
    tasks: [task('B', ['C']), task('C', ['A']), task('A', [])] } });
  expect(() => applyWorkflowPlan(store, { ...saved, requestId: 'mixed',
    bindings: [{ taskId: 'A', card: store.card(a.id) }, { taskId: 'B', card: b }, { taskId: 'C', card: null }] }))
    .toThrow('This dependency would create a cycle.');
  expect(store.snapshot(projectId).cards).toHaveLength(2);
  expect(store.snapshot(projectId).workflows).toHaveLength(0);
});

it('does not let manual dependency edits exceed the shared limit when a plan is attached', () => {
  const f = setup();
  applyWorkflowPlan(f.store, f.input);
  const review = f.flow('review').cardIds[0]!;
  const set = (prerequisiteCardIds: string[]) => setCardRunDependencies(f.store, { cardId: review, prerequisiteCardIds });
  expect(() => set([f.flow('A').cardIds[0]!])).toThrow('bereits zugeordnet');
  const more = Array.from({ length: 7 }, (_, index) =>
    f.store.createCard({ title: 'Card ' + index, projectId: f.projectId, columnId: f.todo.id }).id);
  expect(() => set(more)).toThrow('höchstens acht');
  expect(set(more.slice(1)).canStart).toBe(false);
});

it('requires a working custom prompt argument at save, apply, approval and actual one-shot launch', async () => {
  const { buildAgentArgs } = await import('../../src/main/cli');
  const f = setup();
  const invalid = { ...f.agent, args: ['--batch'] };
  f.store.saveAgent(invalid);
  expect(() => saveWorkflowPlan(f.store, { projectId: f.projectId, previous: null, plan: f.plan })).toThrow('{prompt}');
  expect(() => applyWorkflowPlan(f.store, f.input)).toThrow('{prompt}');
  expect(f.store.snapshot(f.projectId).cards).toHaveLength(0);
  f.store.saveAgent(f.agent);
  applyWorkflowPlan(f.store, f.input);
  const flow = f.flow('setup');
  const start = vi.fn(({ cardId, agentId, stage }: CardStart & { agentId: string }) => {
    expect(f.store.db.inTransaction).toBe(false);
    const { text } = composeStart(cardStartParts(f.store, { cardId, checkout: { path: f.store.project(f.projectId).path, ownFolder: false }, stage }));
    const args = buildAgentArgs(f.store.agent(agentId), text, 'one-shot');
    expect(args).toEqual([expect.stringContaining('--task=Work on this card')]);
    expect(args[0]).toContain('Sample');
    expect(args[0]).toContain('Build the sample');
    return f.store.createSession({ cardId, agentId });
  });
  const engine = new WorkflowEngine(f.store, { start } as unknown as SessionRunner);
  const run = () => engine.setState({ id: flow.id, state: 'running' });
  expect(run().pauseReason).toBe('approval');
  f.store.saveAgent(invalid);
  expect(() => run()).toThrow('{prompt}');
  expect(f.store.isStepApproved(flow.id, 0)).toBe(false);
  expect(f.store.card(flow.cardIds[0]!).columnId).toBe(f.todo.id);
  expect(start).not.toHaveBeenCalled();
  f.store.saveAgent(f.agent);
  expect(run().state).toBe('running');
  expect(start).toHaveBeenCalledTimes(1);
});

it('pauses before an automatic follow-up when its custom profile lost prompt delivery', () => {
  const f = setup();
  const [first, manual] = f.plan.tasks[0]!.steps;
  const plan = { name: 'Two stages', tasks: [{ ...f.plan.tasks[0]!, steps: [manual!, { ...first!, requireApproval: false }] }] };
  const saved = saveWorkflowPlan(f.store, { previous: null, projectId: f.projectId, plan });
  applyWorkflowPlan(f.store, { ...saved, requestId: 'stages', bindings: [{ taskId: 'setup', card: null }] });
  const flow = f.flow('setup');
  const start = vi.fn();
  const engine = new WorkflowEngine(f.store, { start } as unknown as SessionRunner);
  const run = () => engine.setState({ id: flow.id, state: 'running' });
  expect(run().pauseReason).toBe('manual');
  f.store.saveAgent({ ...f.agent, args: [] });
  expect(run()).toMatchObject({ state: 'paused', currentStep: 1, startError: { message: expect.stringContaining('{prompt}') } });
  expect(f.store.card(flow.cardIds[0]!).columnId).toBe(f.testing.id);
  expect(start).not.toHaveBeenCalled();
});

it('rejects concurrent reservations before moving, approving or confirming a manual step', async () => {
  const { createTeamWorkspace } = await import('../../src/main/team-workspace');
  const f = setup();
  const { workspaceId, owner } = createTeamWorkspace(f.store.db, { projectId: f.projectId, workspaceName: 'Sample', ownerName: 'Owner' });
  applyWorkflowPlan(f.store, f.input);
  const flow = f.flow('setup'), cardId = flow.cardIds[0]!;
  const start = vi.fn();
  const engine = new WorkflowEngine(f.store, { start } as unknown as SessionRunner);
  const run = (id: string) => engine.setState({ id, state: 'running' });
  const now = new Date().toISOString();
  f.store.db.prepare(`INSERT INTO team_member_runs (id, workspace_id, project_id, card_id, actor_id, device_id,
    mutation_id, card_revision, base_commit, card_title, card_brief, state, created_at, expires_at, updated_at)
    VALUES ('member-task', ?, ?, ?, ?, 'device', 'mutation', 0, 'base', 'setup', 'Sample', 'reserved', ?, ?, ?)`)
    .run(workspaceId, f.projectId, cardId, owner.id, now, new Date(Date.now() + 60_000).toISOString(), now);
  expect(() => run(flow.id)).toThrow('reserviert');
  expect(f.flow('setup').state).toBe('draft');
  f.store.db.prepare("UPDATE team_member_runs SET state = 'cancelled' WHERE id = 'member-task'").run();
  expect(run(flow.id).pauseReason).toBe('approval');
  const direct = f.store.createSession({ cardId, agentId: f.agent.id });
  expect(() => run(flow.id)).toThrow('reserviert');
  expect(f.store.isStepApproved(flow.id, 0)).toBe(false);
  expect(f.store.card(cardId).columnId).toBe(f.todo.id);
  f.store.finishSession(direct.id, 'exited', 0);
  const manual = f.flow('docs');
  expect(run(manual.id).pauseReason).toBe('manual');
  const other = f.store.createSession({ cardId: manual.cardIds[0]!, agentId: f.agent.id });
  expect(() => run(manual.id)).toThrow('reserviert');
  expect(f.flow('docs').pauseReason).toBe('manual');
  f.store.finishSession(other.id, 'exited', 0);
  expect(run(manual.id).state).toBe('done');
  expect(start).not.toHaveBeenCalled();
});

it('checks a changed predecessor before both entering and confirming a manual successor after restart', () => {
  const f = setup(false);
  applyWorkflowPlan(f.store, f.input);
  const start = vi.fn(({ cardId, agentId }: { cardId: string; agentId: string }) =>
    reserveCardSession(f.store, { cardId, agentId }));
  let engine = new WorkflowEngine(f.store, { start } as unknown as SessionRunner);
  const run = (task: string) => engine.setState({ id: f.flow(task).id, state: 'running' });
  expect(run('setup').pauseReason).toBe('approval');
  expect(run('setup').state).toBe('running');
  const session = start.mock.results[0]!.value;
  f.store.appendOutput(session.id, DONE_MARKER);
  engine.onSessionFinished(f.store.finishSession(session.id, 'exited', 0));
  expect(run('setup').state).toBe('done');
  expect(run('A').pauseReason).toBe('manual');
  const store = f.reopen();
  engine = new WorkflowEngine(store, { start } as unknown as SessionRunner);
  store.updateCard({ id: f.flow('setup').cardIds[0]!, title: 'Revised parent' });
  expect(() => run('A')).toThrow('Abschluss');
  expect(store.workflowProgress(f.flow('A').id, 0)[0]?.state).toBe('manual_wait');
  expect(run('B').startError?.message).toContain('Vorgängerkarte');
  expect(store.card(f.flow('B').cardIds[0]!).columnId).toBe(f.todo.id);
  // A stale branch does not block unrelated manual work.
  expect(run('docs').pauseReason).toBe('manual');
  expect(run('docs').state).toBe('done');
  expect(start).toHaveBeenCalledTimes(1);
});

it.each([false, true])('revalidates a shared agent ancestor behind completed manual branches (edited=%s)', changed => {
  const f = setup(false);
  applyWorkflowPlan(f.store, f.input);
  const start = vi.fn(({ cardId, agentId }: { cardId: string; agentId: string }) =>
    reserveCardSession(f.store, { cardId, agentId }));
  let engine = new WorkflowEngine(f.store, { start } as unknown as SessionRunner);
  const run = (task: string) => engine.setState({ id: f.flow(task).id, state: 'running' });
  expect(run('setup').pauseReason).toBe('approval');
  expect(run('setup').state).toBe('running');
  const session = start.mock.results[0]!.value;
  f.store.appendOutput(session.id, DONE_MARKER);
  engine.onSessionFinished(f.store.finishSession(session.id, 'exited', 0));
  expect(run('setup').state).toBe('done');
  for (const branch of ['A', 'B']) {
    expect(run(branch).pauseReason).toBe('manual');
    expect(run(branch).state).toBe('done');
  }
  const store = f.reopen();
  engine = new WorkflowEngine(store, { start } as unknown as SessionRunner);
  const cardId = f.flow('review').cardIds[0]!;
  if (changed) {
    const source = f.flow('setup').cardIds[0]!;
    store.updateCard({ id: source, description: 'Edited after both branches finished' });
    store.updateCard({ id: source, description: 'Sample' });
    expect(() => reserveCardSession(store, { cardId, agentId: f.agent.id })).toThrow('Abschluss');
    expect(run('review').startError?.message).toContain('Vorgängerkarte');
    expect(store.card(cardId).columnId).toBe(f.todo.id);
    expect(() => run('review')).toThrow('Abschluss');
    expect(run('docs').pauseReason).toBe('manual');
  } else {
    expect(run('review').pauseReason).toBe('manual');
    expect(run('review').state).toBe('done');
  }
  expect(start).toHaveBeenCalledOnce();
});

it('pauses a failed card move without a launch and requires a deliberate retry', () => {
  const f = setup();
  applyWorkflowPlan(f.store, f.input);
  const move = vi.spyOn(f.store, 'moveCard').mockImplementationOnce(() => { throw Error('Column changed'); });
  const start = vi.fn();
  const engine = new WorkflowEngine(f.store, { start } as unknown as SessionRunner);
  const flow = f.flow('docs');
  const run = () => engine.setState({ id: flow.id, state: 'running' });
  expect(run()).toMatchObject({ state: 'paused', currentStep: 0, startError: { message: 'Column changed' } });
  const other = f.store.createSession({ cardId: f.flow('setup').cardIds[0]!, agentId: f.agent.id });
  engine.onSessionFinished(f.store.finishSession(other.id, 'exited', 0));
  expect(move).toHaveBeenCalledTimes(1);
  expect(f.store.card(flow.cardIds[0]!).columnId).toBe(f.todo.id);
  expect(run()).toMatchObject({ state: 'paused', pauseReason: 'manual' });
  expect(f.flow('docs').startError).toBeUndefined();
  expect(move).toHaveBeenCalledTimes(2);
  expect(start).not.toHaveBeenCalled();
});

it('freezes settings when saving a template, never copying arguments or paths into a plan', () => {
  const f = setup();
  f.store.saveAgent({ ...f.agent, command: 'sample-branchloom-command', args: ['sample-private-option', '{prompt}'] });
  expect(workflowPlans(f.store, f.projectId)[0]?.profileReviewRequired).toBe(true);
  expect(() => applyWorkflowPlan(f.store, f.input)).toThrow('Profilzuordnung');
  expect(f.store.snapshot(f.projectId).cards).toEqual([]);
  const saved = saveWorkflowPlan(f.store, { projectId: f.projectId, previous: f.saved, plan: f.plan });
  expect(workflowPlans(f.store, f.projectId)).toEqual([saved]);
  applyWorkflowPlan(f.store, { ...f.input, ...saved });
  const rows = ['workflow_plans', 'workflow_template_profiles', 'workflow_plan_members', 'workflow_plan_step_profiles', 'workflows']
    .map(table => f.store.db.prepare('SELECT * FROM ' + table).all());
  expect(JSON.stringify(rows)).not.toMatch(/sample-private-option|sample-branchloom-command|\{prompt\}/);
  discardWorkflowPlanRun(f.store, { projectId: f.projectId, runId: 'run' });
  deleteWorkflowPlan(f.store, saved);
  expect(f.store.db.prepare('SELECT * FROM workflow_plan_step_profiles').all()).toEqual([]);
  expect(f.store.db.prepare('SELECT * FROM workflow_template_profiles').all()).toEqual([]);
});

it('checks the current agent on every resume and only rebinds the exact reviewed step without starting', async () => {
  const { confirmWorkflowPlanProfile } = await import('../../src/main/workflow-plan');
  const f = setup();
  applyWorkflowPlan(f.store, f.input);
  const start = vi.fn(({ cardId, agentId }: { cardId: string; agentId: string }) => f.store.createSession({ cardId, agentId }));
  const engine = new WorkflowEngine(f.store, { start } as unknown as SessionRunner);
  const flow = f.flow('setup');
  const run = () => engine.setState({ id: flow.id, state: 'running' });
  const paused = run();
  expect(paused.pauseReason).toBe('approval');
  const scope = { projectId: f.projectId, workflowId: flow.id, stepIndex: 0, updatedAt: paused.updatedAt };
  const preview = () => confirmWorkflowPlanProfile(f.store, { ...scope, action: 'preview' });
  expect(preview()).toBeNull();
  for (const patch of [{ role: 'review' as const }, { kind: 'gemini' as const }, { model: 'other-model' },
    { command: 'other-launcher' }, { args: ['--batch', '{prompt}'] }]) {
    f.store.saveAgent({ ...f.agent, ...patch });
    expect(() => run()).toThrow('Profil');
    expect(f.store.isStepApproved(flow.id, 0)).toBe(false);
    expect(preview()?.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(f.store.card(flow.cardIds[0]!).columnId).toBe(f.todo.id);
  }
  const stale = preview()!;
  f.store.saveAgent({ ...f.agent, role: 'review', args: ['--private-synthetic', '{prompt}'] });
  const review = preview()!;
  expect(review).toMatchObject({ kind: 'custom', role: 'review', argumentCount: 2 });
  expect(JSON.stringify(review)).not.toContain('private-synthetic');
  const confirm = { ...scope, action: 'confirm' as const, confirmed: true as const, digest: review.digest };
  expect(() => confirmWorkflowPlanProfile(f.store, { ...confirm, digest: stale.digest })).toThrow();
  expect(() => confirmWorkflowPlanProfile(f.store, { ...confirm, stepIndex: 1 })).toThrow();
  expect(() => confirmWorkflowPlanProfile(f.store, { ...confirm, projectId: 'wrong' })).toThrow();
  expect(() => confirmWorkflowPlanProfile(f.store, { ...confirm, confirmed: false as true })).toThrow();
  const other = f.store.createSession({ cardId: flow.cardIds[0]!, agentId: f.agent.id });
  expect(() => confirmWorkflowPlanProfile(f.store, confirm)).toThrow();
  f.store.finishSession(other.id, 'exited', 0);
  expect(confirmWorkflowPlanProfile(f.store, confirm)).toBeNull();
  expect(() => confirmWorkflowPlanProfile(f.store, confirm)).toThrow();
  expect(f.flow('setup')).toMatchObject({ state: 'paused', pauseReason: 'approval' });
  expect(start).not.toHaveBeenCalled();
  expect(() => engine.setState({ id: flow.id, state: 'running', expected: paused })).toThrow('changed');
  expect(run().state).toBe('running');
  expect(start).toHaveBeenCalledTimes(1);
});

it('holds automatic steps on changed column settings or grants and checks again after restart', async () => {
  const { confirmWorkflowPlanProfile } = await import('../../src/main/workflow-plan');
  const { setProjectCodexWorkflowAccess } = await import('../../src/main/project-agent-rights');
  const { setAgentBrowserPolicy } = await import('../../src/main/agent-browser-policy');
  const { setAgentCardMetadataEnabled } = await import('../../src/main/agent-card-metadata');
  const f = setup();
  const { projectId } = f;
  f.store.saveAgent({ ...f.agent, kind: 'codex', args: [] });
  const [first, manual] = f.plan.tasks[0]!.steps;
  f.store.updateColumn({ id: first!.columnId, agentId: f.agent.id, model: 'initial', effort: 'low' });
  const plan = { name: 'Two stages', tasks: [{ ...f.plan.tasks[0]!, steps: [manual!, { ...first!, requireApproval: false }] }] };
  const saved = saveWorkflowPlan(f.store, { previous: null, projectId, plan });
  applyWorkflowPlan(f.store, { ...saved, requestId: 'stages', bindings: [{ taskId: 'setup', card: null }] });
  const id = f.flow('setup').id;
  const start = vi.fn();
  const engine = new WorkflowEngine(f.store, { start } as unknown as SessionRunner);
  expect(engine.setState({ id, state: 'running' }).pauseReason).toBe('manual');
  f.store.updateColumn({ id: first!.columnId, model: 'replacement' });
  const paused = engine.setState({ id, state: 'running' });
  expect(paused).toMatchObject({ state: 'paused', currentStep: 1, startError: { message: expect.stringContaining('Profil') } });
  expect(f.store.card(paused.cardIds[0]!).columnId).toBe(f.testing.id);
  const store = f.reopen();
  const resumed = new WorkflowEngine(store, { start } as unknown as SessionRunner);
  const run = () => resumed.setState({ id, state: 'running' });
  expect(() => run()).toThrow('Profil');
  store.updateColumn({ id: first!.columnId, model: 'initial', effort: 'high' });
  expect(() => run()).toThrow('Profil');
  store.updateColumn({ id: first!.columnId, effort: 'low' });
  setAgentCardMetadataEnabled(store, { projectId, enabled: true });
  expect(() => run()).toThrow('Profil');
  setAgentCardMetadataEnabled(store, { projectId, enabled: false });
  setAgentBrowserPolicy(store, { projectId, enabled: true, origin: 'http://127.0.0.1:5000' });
  expect(() => run()).toThrow('Profil');
  setAgentBrowserPolicy(store, { projectId, enabled: false, origin: '' });
  setProjectCodexWorkflowAccess(store, { projectId, mode: 'full', acknowledgeFullAccess: true });
  expect(() => run()).toThrow('Profil');
  const review = confirmWorkflowPlanProfile(store, { action: 'preview', projectId, workflowId: id,
    stepIndex: 1, updatedAt: paused.updatedAt });
  expect(review).toMatchObject({ access: 'full', model: 'initial', effort: 'low', kind: 'codex' });
  expect(start).not.toHaveBeenCalled();
});

it('holds a step of Claude Code when the project lets it run commands since it was planned', async () => {
  const { confirmWorkflowPlanProfile } = await import('../../src/main/workflow-plan');
  const { setClaudeCommands } = await import('../../src/main/claude-commands');
  const f = setup(), { projectId, store } = f;
  store.saveAgent({ ...f.agent, kind: 'claude', args: [] });
  setClaudeCommands(store.db, { projectId, shared: false, allowed: false });
  const saved = saveWorkflowPlan(store, { previous: null, projectId, plan: { name: 'Claude', tasks: [f.plan.tasks[0]!] } });
  applyWorkflowPlan(store, { ...saved, requestId: 'claude', bindings: [{ taskId: 'setup', card: null }] });
  expect(workflowPlans(store, projectId)[0]?.profileReviewRequired).toBeUndefined();
  setClaudeCommands(store.db, { projectId, shared: false, allowed: true });
  expect(workflowPlans(store, projectId)[0]?.profileReviewRequired).toBe(true);
  const flow = f.flow('setup'), request = { projectId, workflowId: flow.id, stepIndex: 0, updatedAt: flow.updatedAt };
  expect(confirmWorkflowPlanProfile(store, { action: 'preview', ...request })).toMatchObject({ kind: 'claude', access: 'commands' });
  setClaudeCommands(store.db, { projectId, shared: false, allowed: false });
  expect(confirmWorkflowPlanProfile(store, { action: 'preview', ...request })).toBeNull();
});

it('never silently adopts missing historical bindings and preserves independent routes', async () => {
  const { confirmWorkflowPlanProfile } = await import('../../src/main/workflow-plan');
  const f = setup();
  applyWorkflowPlan(f.store, f.input);
  const flow = f.flow('setup');
  f.store.approveStep(flow.id, 0);
  f.store.db.exec('DROP TABLE workflow_template_profiles; DROP TABLE workflow_plan_step_profiles;');
  const store = f.reopen();
  expect(workflowPlans(store, f.projectId)[0]?.profileReviewRequired).toBe(true);
  expect(() => applyWorkflowPlan(store, { ...f.input, requestId: 'new' })).toThrow('Profilzuordnung');
  const start = vi.fn();
  const engine = new WorkflowEngine(store, { start } as unknown as SessionRunner);
  expect(() => engine.setState({ id: flow.id, state: 'running' })).toThrow('Profil');
  const request = { projectId: f.projectId, workflowId: flow.id, stepIndex: 0, updatedAt: flow.updatedAt };
  const review = confirmWorkflowPlanProfile(store, { ...request, action: 'preview' })!;
  confirmWorkflowPlanProfile(store, { ...request, action: 'confirm', confirmed: true, digest: review.digest });
  expect(store.isStepApproved(flow.id, 0)).toBe(false);
  expect(store.workflow(flow.id).state).toBe('draft');
  expect(engine.setState({ id: flow.id, state: 'running' }).pauseReason).toBe('approval');
  const other = store.createCard({ title: 'Independent', projectId: f.projectId, columnId: f.todo.id });
  const standalone = store.createWorkflow({ projectId: f.projectId, cardIds: [other.id], name: 'Separate', steps: flow.steps });
  expect(() => confirmWorkflowPlanProfile(store, { ...request, workflowId: standalone.id,
    updatedAt: standalone.updatedAt, action: 'preview' })).toThrow();
  expect(engine.setState({ id: standalone.id, state: 'running' }).pauseReason).toBe('approval');
  expect(start).not.toHaveBeenCalled();
});

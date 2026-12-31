import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { changeCardWait, releaseCardWaits } from '../../src/main/card-waits';
import { DONE_MARKER, type SessionRunner } from '../../src/main/cli';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { setProjectRunPause } from '../../src/main/project-pause';
import { StudioStore } from '../../src/main/store';
import { reviewedWorkflows } from '../../src/main/workflow-card-review';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { workflowRoundResults } from '../../src/main/workflow-round-results';
import { WorkflowEngine } from '../../src/main/workflows';

/** A plan of two cards, the bell waits for the doors. Only the agent is simulated. `look`: a person looks at the doors in the end. */
function plan(look = false) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-sorted-card-')), file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  const projectId = store.createProject({ name: 'Train game', path: root }).id;
  const [todo, build, check] = store.snapshot(projectId).columns.map(column => column.id) as [string, string, string];
  const agent = store.saveAgent({ name: 'Builder', kind: 'custom', command: 'synthetic', args: ['--task={prompt}'], enabled: true, role: 'coding', model: null });
  const step = { columnId: build, role: 'coding' as const, agentId: agent.id, requireApproval: false, instruction: 'Build it' };
  const saved = saveWorkflowPlan(store, { projectId, previous: null, plan: { name: 'Train', tasks: [
    { id: 'doors', title: 'doors', description: 'They close before the train leaves', after: [], steps: [step, { ...step, columnId: check, instruction: 'Try it' },
      ...(look ? [{ columnId: check, role: null, requireApproval: false, instruction: 'Look at it' }] : [])] },
    { id: 'bell', title: 'bell', description: 'It rings when the doors close', after: ['doors'], steps: [step] }] } });
  const runId = applyWorkflowPlan(store, { ...saved, requestId: 'run', bindings: ['doors', 'bell'].map(taskId => ({ taskId, card: null })) });
  const start = vi.fn((input: Parameters<SessionRunner['start']>[0]) => {
    input.beforeRoundSpawn?.();
    const session = reserveCardSession(store, { cardId: input.cardId, agentId: input.agentId! });
    input.beforePlanSpawn?.(session.id);
    return session;
  });
  const open = () => new WorkflowEngine(store, { start } as unknown as SessionRunner);
  let engine = open();
  onTestFinished(() => { engine.rounds.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const flow = (task: string) => store.snapshot(projectId).workflows.find(item => item.plan?.task === task)!;
  return {
    get store() { return store; },
    todo, build, check, agent, projectId, start, flow, card: (task: string) => flow(task).cardIds[0]!,
    round: () => store.snapshot(projectId).workflowRound!,
    /** What the results of the round say about each of its cards today. */
    issues: () => Object.fromEntries(workflowRoundResults(store, { projectId, runId })!.tasks.map(task => [store.card(task.cardId).title, task.currentIssue])),
    /** Both cards also wait for a finished card outside of the plan. */
    outside() {
      const { id } = store.createCard({ projectId, columnId: store.snapshot(projectId).columns.at(-1)!.id, title: 'tracks' }), cardIds = ['doors', 'bell'].map(task => flow(task).cardIds[0]!);
      for (const cardId of cardIds) changeCardWait(store, { cardId, prerequisiteCardId: id, waits: true });
      releaseCardWaits(store, { prerequisiteCardId: id, revision: 0, cardIds, released: true });
      return id;
    },
    /** What the window sends when somebody clicks on start or continue. */
    click(task: string) {
      const shown = reviewedWorkflows(store, projectId, [flow(task)])[0]!;
      return engine.setStateFromView({ id: shown.id, state: 'running', expected: { state: shown.state, currentStep: shown.currentStep,
        pauseReason: shown.pauseReason, updatedAt: shown.updatedAt, cardStamp: shown.cardReview!.stamp } });
    },
    startRound() {
      const limits = { approveSteps: true, continueIndependent: false, endAt: new Date(Date.now() + 600_000).toISOString(), maxStarts: 5 };
      const { token } = engine.rounds.request({ projectId, runId, action: 'preview', limits })!;
      engine.rounds.request({ projectId, runId, action: 'start', token, confirmed: true });
    },
    finish() {
      const { id } = store.activeSessionForProject(projectId)!;
      store.appendOutput(id, DONE_MARKER);
      engine.onSessionFinished(store.finishSession(id, 'exited', 0));
    },
    restart() { engine.rounds.dispose(); store.close(); store = new StudioStore(file); engine = open(); },
    /** Where the doors stand now. */
    doors: () => ({ state: flow('doors').state, pause: flow('doors').pauseReason, step: flow('doors').currentStep, error: flow('doors').startError?.message ?? null,
      steps: flow('doors').steps.flatMap((_, index) => store.workflowProgress(flow('doors').id, index).map(row => row.state)), starts: start.mock.calls.length }),
  };
}
type Plan = ReturnType<typeof plan>;

const labels = [['soon'], ['soon', 'checked'], ['checked']];
/** Everything somebody does to find a card again. Never twice the same, so every time counts as an edit. */
const sort = (f: Plan, task: string) => sortCard(f, f.card(task));
const sortCard = ({ store }: Plan, id: string) => {
  const { priority, labels: old } = store.card(id), next = labels[(labels.findIndex(item => item.join() === old.join()) + 1) % labels.length]!;
  store.updateCard({ id, labels: next });
  store.updateCard({ id, priority: priority === 'high' ? 'low' : 'high' });
  store.updateCard({ id, planningArea: 'Station ' + next.length });
  store.updateCard({ id, plannedDueDate: priority === 'high' ? '2027-01-08' : '2027-01-15' });
};
const rework: [string, (f: Plan, id: string) => unknown][] = [
  ['the description', ({ store }, id) => store.updateCard({ id, description: 'They open on both sides' })],
  ['the criteria', ({ store }, id) => createCardCriterion(store, { cardId: id, text: 'Nobody gets caught' })],
  ['the next step', ({ store }, id) => store.updateCard({ id, nextStep: 'Add a sound' })],
  ['a label and the description', ({ store }, id) => store.updateCard({ id, labels: ['later'], description: 'They open on both sides' })],
  ['the description and back', ({ store }, id) => {
    const { description } = store.card(id);
    store.updateCard({ id, description: 'They open on both sides' });
    store.updateCard({ id, description });
  }],
  ['its column', ({ store, todo }, id) => store.moveCard({ id, columnId: todo })],
];

describe('a plan somebody started in the window', () => {
  it('takes the result of its agent although the card was sorted meanwhile, and never runs it twice', () => {
    const f = plan(true);
    f.click('doors');
    sort(f, 'doors');
    f.finish();
    expect(f.doors()).toMatchObject({ state: 'running', step: 1, steps: ['complete', 'running'], error: null, starts: 2 });
    sort(f, 'doors');
    f.finish();
    const done = { state: 'paused', pause: 'manual', step: 2, steps: ['complete', 'complete', 'manual_wait'], error: null, starts: 2 };
    expect(f.doors()).toEqual(done);
    f.restart();
    expect(f.doors()).toEqual(done);
    sort(f, 'doors');
    expect(f.click('doors').state).toBe('done');
    expect(f.doors()).toMatchObject({ state: 'done', steps: ['complete', 'complete', 'complete'], starts: 2 });
    // The bell builds on these doors.
    sort(f, 'doors');
    expect(f.click('bell').state).toBe('running');
  });

  it.each(rework)('asks again when somebody changed %s while the agent worked', (_what, change) => {
    const f = plan();
    f.click('doors');
    change(f, f.card('doors'));
    f.finish();
    expect(f.doors()).toMatchObject({ state: 'paused', step: 0, steps: ['needs_review'], error: expect.stringContaining('Kartenstand'), starts: 1 });
  });

  it('still wants the card of the window at every click', () => {
    const f = plan(), [shown] = reviewedWorkflows(f.store, f.projectId, [f.flow('doors')]), before = shown!.cardReview!.stamp;
    sort(f, 'doors');
    expect(reviewedWorkflows(f.store, f.projectId, [f.flow('doors')])[0]!.cardReview!.stamp).not.toBe(before);
  });
});

describe('a round somebody approved', () => {
  it('goes through all its cards while somebody sorts them, also those that still wait', () => {
    const f = plan();
    f.startRound();
    for (let run = 1; run <= 3; run++) {
      expect(f.start).toHaveBeenCalledTimes(run);
      for (const task of ['doors', 'bell']) sort(f, task);
      f.finish();
    }
    expect(f.round()).toMatchObject({ reason: 'complete', attempts: [{ completed: true }, { completed: true }, { completed: true }] });
    expect(f.start).toHaveBeenCalledTimes(3);
    f.restart();
    expect(f.doors()).toMatchObject({ state: 'done', steps: ['complete', 'complete'] });
    expect(f.issues()).toEqual({ doors: null, bell: null });
    f.store.updateCard({ id: f.card('doors'), description: 'They open on both sides' });
    expect(f.issues()).toEqual({ doors: 'changed', bell: null });
  });

  it('goes on while somebody sorts the finished card its cards wait for', () => {
    const f = plan(), tracks = f.outside();
    f.startRound();
    for (let run = 1; run <= 3; run++) {
      expect(f.start).toHaveBeenCalledTimes(run);
      sortCard(f, tracks);
      f.finish();
    }
    expect(f.round()).toMatchObject({ reason: 'complete' });
    expect(f.start).toHaveBeenCalledTimes(3);
  });

  it.each(rework)('ends when somebody changed %s of the finished card its cards wait for', (_what, change) => {
    const f = plan(), tracks = f.outside();
    f.startRound();
    change(f, tracks);
    f.finish();
    expect(f.round().endedAt).toBeTruthy();
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it.each(rework)('ends when somebody changed %s while the agent worked', (_what, change) => {
    const f = plan();
    f.startRound();
    change(f, f.card('doors'));
    f.finish();
    expect(f.round().endedAt).toBeTruthy();
    expect(f.start).toHaveBeenCalledTimes(1);
    expect(f.flow('bell').state).toBe('draft');
  });

  it.each([...rework, ['its column and back', ({ store, build, todo }, id) => { for (const columnId of [build, todo]) store.moveCard({ id, columnId }); }]] as typeof rework)(
    'ends before a waiting card when somebody changed %s', (what, change) => {
      const f = plan();
      f.startRound();
      f.finish();
      if (what === 'its column') f.store.moveCard({ id: f.card('bell'), columnId: f.check });
      else change(f, f.card('bell'));
      f.finish();
      expect(f.doors().state).toBe('done');
      expect(f.round()).toMatchObject({ reason: 'changed', attempts: [{ completed: true }, { completed: true }] });
      expect(f.start).toHaveBeenCalledTimes(2);
    });
});

describe.each(['plan', 'round'] as const)('what stops a %s', how => {
  const stops: [string, (f: Plan) => unknown][] = [
    ['a pause of the project', ({ store, projectId }) => setProjectRunPause(store, { projectId, paused: true })],
    ['an agent somebody switched off', ({ store, agent }) => store.saveAgent({ ...agent, enabled: false })],
    ['a note somebody took away from the running agent', ({ store, projectId }) => store.db.prepare(`INSERT INTO run_reference_access(run_id, member, source_id, withdrawn)
      VALUES (?, 0, 'note', 1)`).run(store.activeSessionForProject(projectId)!.id)],
  ];
  // Only a round was approved together with the rules of its columns.
  if (how === 'round') stops.push(['a column that may only read from now on',
    ({ store, check }) => store.db.prepare("INSERT INTO phase_rules(column_id, access) VALUES (?, 'read-only')").run(check)]);
  it.each(stops)('%s stops it just the same after the card was sorted', (_what, stop) => {
    const [plain, sorted] = [false, true].map(sorts => {
      const f = plan();
      if (how === 'round') f.startRound(); else f.click('doors');
      if (sorts) sort(f, 'doors');
      stop(f);
      f.finish();
      return { ...f.doors(), round: how === 'round' && [f.round().reason, f.round().attempts.map(item => item.completed)] };
    });
    expect(sorted).toEqual(plain);
    expect(sorted!.starts).toBe(1);
  });
});

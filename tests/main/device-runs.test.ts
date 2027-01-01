import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session, Workflow } from '../../src/shared/types';
import type { SessionRunner } from '../../src/main/cli';
import { deviceRunOverview, markWaitingWorkflows } from '../../src/main/device-run-overview';
import { DEVICE_FULL, deviceRunCount, deviceRunLimit, holdMemberRun, setDeviceRunLimit } from '../../src/main/device-runs';
import { holdSessionUntilExit, releaseExitedSession } from '../../src/main/local-session-occupancy';
import { recordAgentQuestion } from '../../src/main/agent-questions';
import { cardRunGate, reserveCardSession, setCardRunDependencies, setProjectRunCapacity } from '../../src/main/parallel-runs';
import { ProjectQueueEngine } from '../../src/main/queue';
import { setProjectRunPause } from '../../src/main/project-pause';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';

const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
});

/** Synthetic projects. Every start passes the real reservation, only the process itself is missing. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-device-runs-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  stores.push(store);
  const agent = store.agents().find(item => item.kind === 'codex')!;
  const started: Session[] = [];
  const runner = {
    start: ({ cardId, agentId }: { cardId: string; agentId: string }) => {
      const session = reserveCardSession(store, { cardId, agentId });
      started.push(session);
      return session;
    },
    hasLiveProcess: (id: string) => store.session(id).state === 'running',
    stop: (id: string) => { store.finishSession(id, 'stopped', null); },
  } as unknown as SessionRunner;
  const workflows = new WorkflowEngine(store, runner);
  const queue = new ProjectQueueEngine(store, workflows, undefined, undefined, undefined, runner);
  let count = 0;
  const project = (name: string) => {
    const path = join(root, `p${++count}`);
    mkdirSync(path);
    const saved = store.createProject({ name, path });
    const columns = store.snapshot(saved.id).columns;
    const card = (title: string) => store.createCard({ projectId: saved.id, columnId: columns[0]!.id, title });
    const flow = (title: string, steps = 1): Workflow => store.createWorkflow({ projectId: saved.id, name: title, cardIds: [card(title).id],
      steps: Array.from({ length: steps }, (_, index) => ({ id: `s${index}`, columnId: columns[2]!.id, agentId: agent.id, requireApproval: false })) });
    return { id: saved.id, columns, card, flow };
  };
  /** The same order as in the app: the run ends, its own project continues, then the freed slot is offered. */
  const finish = (session: Session, state: 'exited' | 'stopped' = 'exited') => {
    const ended = store.finishSession(session.id, state, state === 'exited' ? 0 : null);
    workflows.onSessionFinished(ended, '[JARVIS_STEP_DONE]');
    queue.onSessionFinished(ended);
    queue.resumeWaiting();
  };
  const titles = () => started.map(item => store.card(item.cardId).title);
  return { file, store, agent, started, titles, runner, workflows, queue, project, finish };
}

describe('own limit for this device', () => {
  it('is unset at first, keeps a chosen value after a restart and can be removed again', () => {
    const { store, file, project } = fixture();
    const only = project('One');
    expect(deviceRunLimit(store.db)).toBeNull();
    expect(cardRunGate(store, only.card('Free').id)).toMatchObject({ canStart: true, device: { limit: null, running: 0 } });
    expect(setDeviceRunLimit(store.db, 3)).toBe(3);
    store.close();
    const reopened = new StudioStore(file);
    stores.push(reopened);
    expect(deviceRunLimit(reopened.db)).toBe(3);
    expect(reopened.snapshot(only.id).workflowLimits).toEqual({ project: 4, device: 3 });
    expect(setDeviceRunLimit(reopened.db, null)).toBeNull();
    expect(deviceRunLimit(reopened.db)).toBeNull();
  });

  it.each([0, 17, 1.5, '2', undefined])('refuses %s as a limit and keeps the saved one', (value) => {
    const { store } = fixture();
    setDeviceRunLimit(store.db, 2);
    expect(() => setDeviceRunLimit(store.db, value as number)).toThrow('zwischen 1 und 16');
    expect(deviceRunLimit(store.db)).toBe(2);
  });

  it('counts runs of every project and refuses the next start before a process exists', () => {
    const { store, agent, project } = fixture();
    const [a, b] = [project('A'), project('B')];
    setDeviceRunLimit(store.db, 1);
    reserveCardSession(store, { cardId: a.card('First').id, agentId: agent.id });
    const next = b.card('Second');
    const gate = cardRunGate(store, next.id);
    expect(gate).toMatchObject({ runningCount: 0, capacity: 4, canStart: false, waitsForSlot: true, device: { limit: 1, running: 1 } });
    expect(gate.blockers).toEqual(['Obergrenze dieses Geräts erreicht: 1 von 1 Plätzen belegt.']);
    expect(() => reserveCardSession(store, { cardId: next.id, agentId: agent.id })).toThrow('Obergrenze dieses Geräts');
    expect(store.latestSession(next.id)).toBeNull();
  });

  it('leaves active runs alone when the limit is lowered', () => {
    const { store, agent, project } = fixture();
    const [a, b] = [project('A'), project('B')];
    const runs = [a, b].map(item => reserveCardSession(store, { cardId: item.card('Run').id, agentId: agent.id }));
    setDeviceRunLimit(store.db, 1);
    expect(runs.map(run => store.session(run.id).state)).toEqual(['running', 'running']);
    expect(cardRunGate(store, a.card('Later').id).device).toEqual({ limit: 1, running: 2 });
  });

  it('keeps the slot of a stopped run until its process has ended', () => {
    const { store, agent, project } = fixture();
    const [a, b] = [project('A'), project('B')];
    setDeviceRunLimit(store.db, 1);
    const run = reserveCardSession(store, { cardId: a.card('Stopping').id, agentId: agent.id });
    holdSessionUntilExit(store.db, run.id);
    store.finishSession(run.id, 'stopped', null);
    const next = b.card('Next');
    expect(cardRunGate(store, next.id).canStart).toBe(false);
    releaseExitedSession(store.db, run.id);
    expect(cardRunGate(store, next.id).canStart).toBe(true);
  });

  it('gives a team run on this device one slot and frees it exactly once', () => {
    const { store, project } = fixture();
    const a = project('A');
    setDeviceRunLimit(store.db, 1);
    const run = { workspaceId: 'w', projectId: 'shared', cardId: 'c1' };
    const release = holdMemberRun(store.db, run);
    expect(cardRunGate(store, a.card('Local').id).device).toEqual({ limit: 1, running: 1 });
    expect(() => holdMemberRun(store.db, { ...run, cardId: 'c2' })).toThrow(DEVICE_FULL);
    release();
    const again = holdMemberRun(store.db, run);
    release();
    expect(cardRunGate(store, a.card('Other').id).canStart).toBe(false);
    again();
    expect(cardRunGate(store, a.card('Third').id).canStart).toBe(true);
  });

  it('gives no slot to a local check that starts no agent', () => {
    const { store } = fixture();
    setDeviceRunLimit(store.db, 1);
    const run = { workspaceId: 'w', projectId: 'p', cardId: 'c' };
    const checked = holdMemberRun(store.db, run, false);
    expect(deviceRunCount(store.db)).toBe(0);
    // The check may also begin while an agent takes the only slot.
    const release = holdMemberRun(store.db, run);
    holdMemberRun(store.db, { ...run, cardId: 'c2' }, false)();
    checked();
    expect(deviceRunCount(store.db)).toBe(1);
    release();
    expect(deviceRunCount(store.db)).toBe(0);
    store.close();
  });
});

describe('waiting for a slot', () => {
  it('runs four tasks on two slots in the order in which they began to wait', () => {
    const { store, project, workflows, titles, started, finish } = fixture();
    setDeviceRunLimit(store.db, 2);
    const flows = ['A', 'B', 'C', 'D'].map(name => project(name).flow(name));
    for (const flow of flows) workflows.setState({ id: flow.id, state: 'running' });
    expect(titles()).toEqual(['A', 'B']);
    for (const flow of flows.slice(2)) {
      const waiting = store.workflow(flow.id);
      expect(waiting.state).toBe('running');
      expect(waiting.startError ?? null).toBeNull();
      expect(store.card(flow.cardIds[0]!).columnId).not.toBe(flow.steps[0]!.columnId);
    }
    finish(started[1]!);
    expect(titles()).toEqual(['A', 'B', 'C']);
    finish(started[0]!);
    expect(titles()).toEqual(['A', 'B', 'C', 'D']);
    finish(started[2]!);
    finish(started[3]!);
    expect(flows.map(flow => store.workflow(flow.id).state)).toEqual(['done', 'done', 'done', 'done']);
    expect(started).toHaveLength(4);
  });

  it('lets a waiting project go before the next step of the route that just finished', () => {
    const { store, project, workflows, titles, started, finish } = fixture();
    setDeviceRunLimit(store.db, 1);
    workflows.setState({ id: project('Long').flow('Long', 2).id, state: 'running' });
    workflows.setState({ id: project('Short').flow('Short').id, state: 'running' });
    finish(started[0]!);
    expect(titles()).toEqual(['Long', 'Short']);
    finish(started[1]!);
    expect(titles()).toEqual(['Long', 'Short', 'Long']);
  });

  it('waits for a project slot as well instead of failing the route', () => {
    const { store, project, workflows, started, titles, finish } = fixture();
    const a = project('A');
    setProjectRunCapacity(store, { projectId: a.id, capacity: 1 });
    const useWorktree = (flow: Workflow) => {
      store.db.prepare('UPDATE workflows SET steps_json = ? WHERE id = ?')
        .run(JSON.stringify(flow.steps.map(step => ({ ...step, useWorktree: true }))), flow.id);
      return flow;
    };
    const flows = [useWorktree(a.flow('One')), useWorktree(a.flow('Two'))];
    for (const flow of flows) workflows.setState({ id: flow.id, state: 'running' });
    expect(titles()).toEqual(['One']);
    expect(store.workflow(flows[1]!.id).state).toBe('running');
    expect(store.workflow(flows[1]!.id).startError ?? null).toBeNull();
    finish(started[0]!);
    expect(titles()).toEqual(['One', 'Two']);
  });

  it('never continues a route that the person stopped, whichever way a project slot becomes free', () => {
    const { store, project, workflows, queue, started, titles, finish } = fixture();
    const a = project('A');
    setProjectRunCapacity(store, { projectId: a.id, capacity: 1 });
    const flows = ['Stopped run', 'Paused while waiting', 'Running'].map(name => {
      const flow = a.flow(name);
      store.db.prepare('UPDATE workflows SET steps_json = ? WHERE id = ?').run(JSON.stringify(flow.steps.map(step => ({ ...step, useWorktree: true }))), flow.id);
      return flow;
    });
    const [stopped, paused, running] = flows;
    // One route loses its run through a stop, the other one is paused before it ever got a slot.
    workflows.setState({ id: stopped!.id, state: 'running' });
    workflows.setState({ id: paused!.id, state: 'running' });
    workflows.setState({ id: paused!.id, state: 'paused' });
    finish(started[0]!, 'stopped');
    expect(store.workflow(stopped!.id).state).toBe('paused');
    workflows.setState({ id: running!.id, state: 'running' });
    expect(titles()).toEqual(['Stopped run', 'Running']);
    setProjectRunCapacity(store, { projectId: a.id, capacity: 4 });
    queue.resumeWaiting();
    finish(started[1]!);
    expect(titles()).toEqual(['Stopped run', 'Running']);
    expect([stopped, paused].map(flow => store.workflow(flow!.id).state)).toEqual(['paused', 'paused']);
    // Only a new decision starts it.
    workflows.setState({ id: paused!.id, state: 'running' });
    expect(titles()).toEqual(['Stopped run', 'Running', 'Paused while waiting']);
  });

  it('still stops a route that is blocked by more than a missing slot', () => {
    const { store, project, workflows, agent } = fixture();
    setDeviceRunLimit(store.db, 1);
    const [a, b] = [project('A'), project('B')];
    workflows.setState({ id: a.flow('Running').id, state: 'running' });
    const flow = b.flow('Busy card');
    store.db.prepare("INSERT INTO project_run_capacity (project_id, max_running) VALUES (?, 1)").run(b.id);
    const busy = store.createSession({ cardId: flow.cardIds[0]!, agentId: agent.id });
    expect(() => workflows.setState({ id: flow.id, state: 'running' })).toThrow();
    expect(store.workflow(flow.id).state).toBe('paused');
    expect(store.session(busy.id).state).toBe('running');
  });

  it('skips a route that was paused while it waited', () => {
    const { store, project, workflows, titles, started, finish } = fixture();
    setDeviceRunLimit(store.db, 1);
    const flows = ['A', 'B', 'C'].map(name => project(name).flow(name));
    for (const flow of flows) workflows.setState({ id: flow.id, state: 'running' });
    workflows.setState({ id: flows[1]!.id, state: 'paused' });
    finish(started[0]!);
    expect(titles()).toEqual(['A', 'C']);
    expect(store.workflow(flows[1]!.id).state).toBe('paused');
  });

  it('does not let a route that fails to start keep the slot from the next one', () => {
    const { store, project, workflows, titles, started, finish } = fixture();
    setDeviceRunLimit(store.db, 1);
    const flows = ['A', 'B', 'C'].map(name => project(name).flow(name));
    for (const flow of flows) workflows.setState({ id: flow.id, state: 'running' });
    store.db.prepare("UPDATE cards SET archived_at = '2026-12-22T00:00:00.000Z' WHERE id = ?").run(flows[1]!.cardIds[0]!);
    finish(started[0]!);
    expect(titles()).toEqual(['A', 'C']);
    expect(store.workflow(flows[1]!.id).state).toBe('paused');
    expect(store.workflow(flows[1]!.id).startError?.message).toBeTruthy();
  });

  it('starts waiting work when the limit is raised or removed', () => {
    const { store, project, workflows, queue, titles } = fixture();
    setDeviceRunLimit(store.db, 1);
    for (const name of ['A', 'B', 'C', 'D']) workflows.setState({ id: project(name).flow(name).id, state: 'running' });
    setDeviceRunLimit(store.db, 2);
    queue.resumeWaiting();
    expect(titles()).toEqual(['A', 'B']);
    setDeviceRunLimit(store.db, null);
    queue.resumeWaiting();
    expect(titles()).toEqual(['A', 'B', 'C', 'D']);
  });

  it('keeps a queue ready without claiming a card and starts it in its turn', () => {
    const { store, project, workflows, queue, titles, started, finish } = fixture();
    setDeviceRunLimit(store.db, 1);
    const [a, b, c] = [project('A'), project('B'), project('C')];
    workflows.setState({ id: a.flow('Direct').id, state: 'running' });
    const template = b.flow('Template');
    b.card('Queued');
    queue.setState({ projectId: b.id, state: 'running', templateWorkflowId: template.id });
    workflows.setState({ id: c.flow('Behind').id, state: 'running' });
    expect(store.projectQueue(b.id)).toMatchObject({ state: 'running', activeWorkflowId: null,
      pauseReason: 'Wartet auf einen freien Platz auf diesem Gerät.' });
    finish(started[0]!);
    expect(titles()).toEqual(['Direct', 'Queued']);
    expect(store.projectQueue(b.id)).toMatchObject({ state: 'running', pauseReason: null });
    finish(started[1]!);
    expect(titles()).toEqual(['Direct', 'Queued', 'Behind']);
    queue.dispose();
  });

  it('starts nothing on its own after a restart', () => {
    const { store, file, project, workflows } = fixture();
    setDeviceRunLimit(store.db, 1);
    const flows = ['A', 'B'].map(name => project(name).flow(name));
    for (const flow of flows) workflows.setState({ id: flow.id, state: 'running' });
    store.close();
    const reopened = new StudioStore(file);
    stores.push(reopened);
    const starts: string[] = [];
    const runner = { start: ({ cardId }: { cardId: string }) => { starts.push(cardId); }, stop: () => undefined } as unknown as SessionRunner;
    const engine = new WorkflowEngine(reopened, runner);
    new ProjectQueueEngine(reopened, engine).resumeWaiting();
    expect(starts).toEqual([]);
    expect(flows.map(flow => reopened.workflow(flow.id).state)).toEqual(['paused', 'paused']);
  });
});

describe('overview of this device', () => {
  it('keeps a long route short and says how many cards follow', () => {
    const { store, agent, project, workflows } = fixture();
    const busy = project('Busy');
    const long = project('Long');
    setDeviceRunLimit(store.db, 1);
    workflows.setState({ id: busy.flow('Active').id, state: 'running' });
    const cards = Array.from({ length: 8 }, (_, index) => long.card(`Card ${index + 1}`));
    const route = store.createWorkflow({ projectId: long.id, name: 'Long', cardIds: cards.map(card => card.id),
      steps: [{ id: 's', columnId: long.columns[2]!.id, agentId: agent.id, requireApproval: false }] });
    workflows.setState({ id: route.id, state: 'running' });
    const waiting = deviceRunOverview(store).waiting;
    expect(waiting.map(item => [item.title, item.reason, item.behind])).toEqual([
      ['Card 1', 'device', 0], ['Card 2', 'step', 0], ['Card 3', 'step', 0], ['Card 4', 'step', 0], ['Card 5', 'step', 3]]);
  });

  it('marks a running route that only waits for a slot, so that no view calls it a run', () => {
    const { store, project, workflows } = fixture();
    const one = project('One');
    const two = project('Two');
    setDeviceRunLimit(store.db, 1);
    const [active, waiting] = [one.flow('Active'), two.flow('Waiting')];
    workflows.setState({ id: active.id, state: 'running' });
    workflows.setState({ id: waiting.id, state: 'running' });
    expect(markWaitingWorkflows(store.db, [store.workflow(waiting.id)])[0]).toMatchObject({ state: 'running', slotWait: 'device' });
    const untouched = [store.workflow(active.id)];
    expect(markWaitingWorkflows(store.db, untouched)[0]).toBe(untouched[0]);
  });

  it('is empty and changes nothing while no agent works', () => {
    const { store, project } = fixture();
    project('Quiet').card('Untouched');
    const changes = () => store.db.prepare('SELECT total_changes()').pluck().get();
    const before = changes();
    expect(deviceRunOverview(store)).toMatchObject({ limit: null, occupied: 0, running: [], waiting: [], paused: [], morePaused: 0, projects: [] });
    expect(changes()).toBe(before);
  });

  it('shows runs of all projects, waiting tasks with their place and the smallest limit', () => {
    const { store, project, workflows, started } = fixture();
    setDeviceRunLimit(store.db, 2);
    const projects = ['A', 'B', 'C', 'D'].map(project);
    for (const [index, item] of projects.entries())
      workflows.setState({ id: item.flow(['First', 'Second', 'Third', 'Fourth'][index]!).id, state: 'running' });
    setProjectRunCapacity(store, { projectId: projects[0]!.id, capacity: 1 });
    const view = deviceRunOverview(store);
    expect(view).toMatchObject({ limit: 2, occupied: 2, paused: [] });
    expect(view.running.map(run => [run.kind, run.id, run.projectName, run.title, run.stopping, run.question]))
      .toEqual([['session', started[0]!.id, 'A', 'First', false, null], ['session', started[1]!.id, 'B', 'Second', false, null]]);
    expect(view.waiting.map(item => [item.projectName, item.title, item.reason, item.position])).toEqual([
      ['C', 'Third', 'device', 1], ['D', 'Fourth', 'device', 2]]);
    expect(view.waiting[0]!.since).toMatch(/^\d{4}-/);
    expect(view.projects.map(item => [item.projectName, item.running, item.capacity, item.effective])).toEqual([
      ['A', 1, 1, { value: 1, source: 'project' }],
      ['B', 1, 4, { value: 2, source: 'device' }],
      ['C', 0, 4, { value: 2, source: 'device' }],
      ['D', 0, 4, { value: 2, source: 'device' }]]);
    const deciding = (limit: number) => {
      setDeviceRunLimit(store.db, limit);
      return deviceRunOverview(store).projects.map(item => item.effective.source);
    };
    // All projects share the places of the device, so it decides when both numbers are equal.
    expect(deciding(4)).toEqual(['project', 'device', 'device', 'device']);
    expect(deciding(5)).toEqual(['project', 'project', 'project', 'project']);
  });

  it('names a serial step and an unfinished predecessor as their own reasons', () => {
    const { store, project, workflows, agent } = fixture();
    const a = project('A');
    const cards = ['One', 'Two'].map(a.card);
    const serial = store.createWorkflow({ projectId: a.id, name: 'Serial', cardIds: cards.map(card => card.id),
      steps: [{ id: 's', columnId: a.columns[2]!.id, agentId: agent.id, requireApproval: false }] });
    workflows.setState({ id: serial.id, state: 'running' });
    expect(deviceRunOverview(store).waiting.map(item => [item.title, item.reason, item.position])).toEqual([['Two', 'step', null]]);
    const b = project('B');
    const [before, after] = ['Before', 'After'].map(b.card);
    setCardRunDependencies(store, { cardId: after!.id, prerequisiteCardIds: [before!.id] });
    const parallel = store.createWorkflow({ projectId: b.id, name: 'Parallel', cardIds: [before!.id, after!.id],
      steps: [{ id: 'p', columnId: b.columns[2]!.id, agentId: agent.id, requireApproval: false, parallel: true, useWorktree: true }] });
    store.db.prepare("UPDATE workflows SET state = 'running' WHERE id = ?").run(parallel.id);
    store.ensureWorkflowProgress(parallel.id, 0, parallel.cardIds);
    const run = reserveCardSession(store, { cardId: before!.id, agentId: agent.id });
    store.beginWorkflowCard(parallel.id, 0, before!.id, run.id);
    const entry = deviceRunOverview(store).waiting.find(item => item.title === 'After');
    expect(entry).toMatchObject({ reason: 'prerequisite', position: null });
    expect(entry!.detail).toContain('Before');
  });

  it('shows the next card of a queue once, with the number of cards behind it', () => {
    const { store, project, queue } = fixture();
    const a = project('A');
    const template = a.flow('Template');
    for (const title of ['Now', 'Next', 'Later', 'Last']) a.card(title);
    queue.setState({ projectId: a.id, state: 'running', templateWorkflowId: template.id });
    const view = deviceRunOverview(store);
    expect(view.running.map(item => item.title)).toEqual(['Now']);
    expect(view.waiting).toMatchObject([{ kind: 'queue', title: 'Next', reason: 'queue', behind: 2, position: null }]);
    expect(view.projects[0]!.effective).toEqual({ value: 1, source: 'queue' });
    queue.dispose();
  });

  it('separates a requested stop, a real question and paused work', () => {
    const { store, project, workflows, queue, agent, started } = fixture();
    const [a, b, c, d] = [project('A'), project('B'), project('C'), project('D')];
    const stopping = reserveCardSession(store, { cardId: a.card('Stopping').id, agentId: agent.id });
    holdSessionUntilExit(store.db, stopping.id);
    store.finishSession(stopping.id, 'stopped', null);
    const asking = reserveCardSession(store, { cardId: b.card('Asking').id, agentId: agent.id });
    const question = recordAgentQuestion(store, { sessionId: asking.id, requestId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', question: 'Which color?' });
    const flow = c.flow('Held');
    workflows.setState({ id: flow.id, state: 'running' });
    workflows.setState({ id: flow.id, state: 'paused' });
    setProjectRunPause(store, { projectId: d.id, paused: true });
    const view = deviceRunOverview(store);
    expect(view.running.map(run => [run.title, run.stopping, run.question?.id ?? null])).toEqual([
      ['Stopping', true, null], ['Asking', false, question.id]]);
    expect(view.paused.map(item => [item.kind, item.projectName, item.reason]).sort()).toEqual([
      ['project', 'D', 'project'], ['workflow', 'C', 'review']]);
    store.updateCard({ id: asking.cardId, title: 'Changed meanwhile' });
    expect(deviceRunOverview(store).running[1]!.question).toBeNull();
    releaseExitedSession(store.db, stopping.id);
    expect(started).toHaveLength(1);
    queue.dispose();
  });

  it('counts a shared run without inventing a title and reports an interrupted run after a restart', () => {
    const { store, file, project, agent } = fixture();
    const run = reserveCardSession(store, { cardId: project('A').card('Interrupted').id, agentId: agent.id });
    const release = holdMemberRun(store.db, { workspaceId: 'w', projectId: 'remote', cardId: 'remote-card' });
    expect(deviceRunOverview(store)).toMatchObject({ occupied: 2, running: [{ kind: 'session' },
      { kind: 'member', workspaceId: 'w', cardId: 'remote-card', projectName: null, title: null, question: null }] });
    release();
    store.close();
    const reopened = new StudioStore(file);
    stores.push(reopened);
    expect(deviceRunOverview(reopened)).toMatchObject({ occupied: 0, running: [],
      paused: [{ kind: 'session', sourceId: run.id, title: 'Interrupted', reason: 'interrupted' }] });
  });

  it('tells when a test last started or ended, by hand or in the line', () => {
    const f = fixture(), shop = f.project('Island shop'), card = shop.card('Hats');
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString();
    expect(deviceRunOverview(f.store).testedAt).toBeNull();
    f.store.db.prepare(`INSERT INTO card_test_runs (id, card_id, project_id, origin, script, work, state, started_at)
      VALUES ('hand', ?, ?, 'person', 'test', 'work', 'running', ?)`).run(card.id, shop.id, at(1));
    expect(deviceRunOverview(f.store).testedAt).toBe(at(1));
    f.store.db.prepare("UPDATE card_test_runs SET state = 'passed', finished_at = ? WHERE id = 'hand'").run(at(2));
    expect(deviceRunOverview(f.store).testedAt).toBe(at(2));
    f.store.db.pragma('foreign_keys = OFF');
    f.store.db.prepare(`INSERT INTO integration_test_runs (item_id, card_id, source_head, target_head, card_fingerprint, script_name, script_hash, state, output_tail, started_at)
      VALUES (1, ?, 'a', 'b', 'c', 'test', 'd', 'running', '', ?)`).run(card.id, at(3));
    expect(deviceRunOverview(f.store).testedAt).toBe(at(3));
  });
});

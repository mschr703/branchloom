import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { SessionRunner } from '../../src/main/cli';
import { cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { StudioStore } from '../../src/main/store';
import { directWorkflowLinks, linkWorkflowCards } from '../../src/main/workflow-card-link';
import { confirmManualPlanResult, workflowManualIssues } from '../../src/main/workflow-manual-review';
import { applyWorkflowPlan, discardWorkflowPlanRun, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { endWorkflowPlanRun } from '../../src/main/workflow-plan-end';
import { WorkflowEngine } from '../../src/main/workflows';
import type { Card } from '../../src/shared/types';
import type { WorkflowPlanTask } from '../../src/shared/workflow-plan';

function setup(agentChild = false) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manual-'));
  const file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const projectId = store.createProject({ name: 'Local', path: root }).id;
  const [todo, working] = store.snapshot(projectId).columns;
  const make = (title: string) => store.createCard({ title, projectId, columnId: todo!.id, description: 'Check the title' });
  const [a, b, c] = [make('First'), make('Next'), make('Review')] as const;
  const task = (card: Card, after: string[]) => ({ id: card.id, title: card.title, description: '', after,
    steps: [{ columnId: working!.id, instruction: 'Review the sample', role: null, requireApproval: false }] });
  const tasks: WorkflowPlanTask[] = [task(c, [b.id]), task(b, [a.id]), task(a, [])];
  if (agentChild) {
    const agent = store.saveAgent({ name: 'Local checker', kind: 'custom', command: 'synthetic', args: ['--task={prompt}'],
      enabled: true, role: 'coding', model: null });
    tasks[1]!.steps = [{ columnId: working!.id, instruction: 'Review', role: 'coding', agentId: agent.id, requireApproval: false }];
  }
  const saved = saveWorkflowPlan(store, { projectId, previous: null, plan: { name: 'Wait for review', tasks } });
  const version = (card: Card) => ({ id: card.id, updatedAt: store.card(card.id).updatedAt });
  const pair = () => ({ projectId, first: version(a), next: version(b), confirmed: true as const });
  const connect = () => linkWorkflowCards(store, pair());
  const links = () => directWorkflowLinks(store, projectId, true);
  const input = () => ({ ...saved, requestId: 'approved-route',
    bindings: [a, b, c].map(card => ({ taskId: card.id, card: version(card) })) });
  const flow = (card: Card) => store.snapshot(projectId).workflows.find(w => w.cardIds[0] === card.id)!;
  const start = vi.fn();
  const run = (card: Card) => new WorkflowEngine(store, { start } as unknown as SessionRunner)
    .setState({ id: flow(card).id, state: 'running' });
  const release = (card: Card) => {
    expect(run(card).pauseReason).toBe('manual');
    expect(run(card).state).toBe('done');
  };
  const issues = () => workflowManualIssues(store, projectId);
  const confirm = () => ({ ...issues()[0]!, projectId, confirmed: true as const });
  return { get store() { return store; }, projectId, a, b, c, saved, pair, connect, links, input, run, start,
    flow, release, issues, confirm, restart: () => { store.close(); store = new StudioStore(file); } };
}

it('reuses only the explicitly reviewed link and reinstates its original identity when its child finishes', () => {
  const f = setup();
  f.connect();
  const before = f.links();
  const original = () => f.store.db.prepare('SELECT * FROM card_run_dependencies').all();
  const initial = original();
  expect(() => applyWorkflowPlan(f.store, f.input())).toThrow();
  expect(() => applyWorkflowPlan(f.store, { ...f.input(), reuseLinks: before })).toThrow();
  expect(() => applyWorkflowPlan(f.store, { ...f.input(), confirmReuse: true, reuseLinks: [...before, ...before] })).toThrow();
  expect(() => applyWorkflowPlan(f.store, { ...f.input(), confirmReuse: true, reuseLinks: [{ ...before[0]!, stamp: undefined }] })).toThrow();
  expect(f.store.snapshot(f.projectId).workflows).toHaveLength(0);
  applyWorkflowPlan(f.store, { ...f.input(), confirmReuse: true, reuseLinks: before });
  expect(f.store.snapshot(f.projectId).cards).toHaveLength(3);
  expect(f.links()).toHaveLength(0);
  expect(cardRunGate(f.store, f.b.id).canStart).toBe(false);
  expect(() => linkWorkflowCards(f.store, { ...f.pair(), remove: { revision: before[0]!.revision } })).toThrow();
  setCardRunDependencies(f.store, { cardId: f.b.id, prerequisiteCardIds: [] });
  expect(original()).toEqual(initial);
  f.restart();
  f.release(f.a);
  expect(cardRunGate(f.store, f.b.id).canStart).toBe(true);
  f.release(f.b);
  expect(original()).toEqual(initial);
  expect(f.links()).toMatchObject([{ firstId: f.a.id, nextId: f.b.id }]);
  expect(cardRunGate(f.store, f.b.id).canStart).toBe(false);
  expect(f.start).not.toHaveBeenCalled();
});

it('rejects stale approvals even after editing and reverting the producer, or removing and re-adding the same edge', () => {
  const f = setup();
  f.connect();
  const first = f.links();
  f.store.updateCard({ id: f.a.id, title: 'Edited' });
  f.store.updateCard({ id: f.a.id, title: f.a.title });
  expect(() => applyWorkflowPlan(f.store, { ...f.input(), confirmReuse: true, reuseLinks: first })).toThrow('Verbindung');
  const second = f.links();
  linkWorkflowCards(f.store, { ...f.pair(), remove: { revision: second[0]!.revision } });
  f.connect();
  expect(() => applyWorkflowPlan(f.store, { ...f.input(), confirmReuse: true, reuseLinks: second })).toThrow('Verbindung');
  const third = f.links();
  f.store.db.prepare(`INSERT INTO card_splits (id,parent_card_id,child_card_id,depends_on_card_id,position,created_at)
    VALUES ('split',?,?,?,1,?)`).run(f.a.id,f.b.id,f.a.id,new Date().toISOString());
  expect(() => applyWorkflowPlan(f.store, { ...f.input(), confirmReuse: true, reuseLinks: third })).toThrow('Verbindung');
  expect(f.store.snapshot(f.projectId).workflows).toEqual([]);
});

it.each(['discard', 'cancel'])('keeps the original direct link after %s, including its original creation time', action => {
  const f = setup();
  f.connect();
  const old = f.store.db.prepare('SELECT * FROM card_run_dependencies').get();
  const before = f.links();
  const runId = applyWorkflowPlan(f.store, { ...f.input(), confirmReuse: true, reuseLinks: before });
  const scope = { projectId: f.projectId, runId };
  if (action === 'discard') discardWorkflowPlanRun(f.store, scope);
  else {
    f.release(f.a);
    const preview = endWorkflowPlanRun(f.store, { ...scope, action: 'preview' });
    expect(preview.releases.find(item => item.cardId === f.b.id)?.kept).toBe(1);
    endWorkflowPlanRun(f.store, { ...scope, action: 'end', token: preview.token, confirmed: true });
  }
  expect(f.links()).toHaveLength(1);
  expect(() => applyWorkflowPlan(f.store, { ...f.input(), requestId: 'stale', confirmReuse: true, reuseLinks: before })).toThrow('Verbindung');
  expect(f.store.db.prepare('SELECT * FROM card_run_dependencies').get()).toEqual(old);
});

it('requires a fresh manual decision after restart for both a direct agent start and a paused successor', () => {
  const f = setup();
  applyWorkflowPlan(f.store, f.input());
  f.release(f.a);
  expect(f.run(f.b).pauseReason).toBe('manual');
  f.restart();
  expect(f.issues()).toEqual([]);
  f.store.updateCard({ id: f.a.id, description: 'A new requirement' });
  const previousWindow = f.confirm();
  f.restart();
  expect(() => confirmManualPlanResult(f.store, previousWindow)).toThrow();
  const stale = f.confirm();
  expect(cardRunGate(f.store, f.b.id).canStart).toBe(false);
  expect(() => reserveCardSession(f.store, { cardId: f.b.id, agentId: f.store.agents()[0]!.id })).toThrow('manuellen Abschluss');
  expect(() => f.run(f.b)).toThrow('manuellen Abschluss');
  expect(f.store.workflowProgress(f.flow(f.b).id, 0)[0]?.state).toBe('manual_wait');
  f.store.updateCard({ id: f.a.id, description: 'Changed twice' });
  f.store.updateCard({ id: f.a.id, description: 'A new requirement' });
  expect(() => confirmManualPlanResult(f.store, stale)).toThrow();
  const fresh = f.confirm();
  expect(() => confirmManualPlanResult(f.store, { ...fresh, cardId: f.c.id })).toThrow();
  expect(() => confirmManualPlanResult(f.store, { ...fresh, confirmed: false as true })).toThrow();
  expect(confirmManualPlanResult(f.store, fresh)).toBe(true);
  expect(() => confirmManualPlanResult(f.store, fresh)).toThrow();
  expect(f.flow(f.b).state).toBe('paused');
  expect(f.start).not.toHaveBeenCalled();
  expect(f.run(f.b).state).toBe('done');
});

it('rechecks upstream changes for later steps and never invents historical approvals', () => {
  const f = setup();
  applyWorkflowPlan(f.store, f.input());
  f.release(f.a);
  f.release(f.b);
  f.store.db.prepare('DELETE FROM workflow_plan_manual_results').run();
  f.restart();
  const [a, b] = f.issues();
  expect([a?.cardId, b?.cardId]).toEqual([f.a.id, f.b.id]);
  expect(() => f.run(f.c)).toThrow('manuellen Abschluss');
  expect(() => confirmManualPlanResult(f.store, { ...b!, projectId: f.projectId, confirmed: true })).toThrow();
  confirmManualPlanResult(f.store, f.confirm());
  expect(() => confirmManualPlanResult(f.store, { ...b!, projectId: f.projectId, confirmed: true })).toThrow();
  confirmManualPlanResult(f.store, f.confirm());
  expect(f.issues()).toEqual([]);
  f.store.updateCard({ id: f.a.id, title: 'Different handoff' });
  expect(() => f.run(f.c)).toThrow('manuellen Abschluss');
  confirmManualPlanResult(f.store, f.confirm());
  expect(f.confirm().cardId).toBe(f.b.id);
  confirmManualPlanResult(f.store, f.confirm());
  f.release(f.c);
  expect(f.start).not.toHaveBeenCalled();
});

it('holds the round and direct route on a changed manual handoff and checks again immediately before spawn', () => {
  const f = setup(true);
  const scope = { projectId: f.projectId, runId: applyWorkflowPlan(f.store, f.input()) };
  f.release(f.a);
  const spawned = vi.fn();
  const engine = new WorkflowEngine(f.store, { start: (input: Parameters<SessionRunner['start']>[0]) => {
    f.store.updateCard({ id: f.a.id, title: 'Changed during preparation' });
    input.beforeRoundSpawn!();
    spawned();
  } } as unknown as SessionRunner);
  const preview = () => engine.rounds.request({ ...scope, action: 'preview', limits: {
    endAt: new Date(Date.now() + 60_000).toISOString(), maxStarts: 2, approveSteps: true, continueIndependent: true,
  } })!;
  const start = (token: string) => engine.rounds.request({ ...scope, action: 'start', confirmed: true, token });
  try {
    const old = preview();
    f.store.updateCard({ id: f.a.id, title: 'Changed before review' });
    expect(() => start(old.token)).toThrow();
    expect(() => f.run(f.b)).toThrow('manuellen Abschluss');
    expect(f.store.card(f.b.id).columnId).toBe(f.b.columnId);
    expect(f.start).not.toHaveBeenCalled();
    const held = preview();
    expect(held.tasks.find(t => t.cardId === f.b.id)).toMatchObject({ boundary: 'blocked', steps: [] });
    confirmManualPlanResult(f.store, f.confirm());
    expect(() => start(held.token)).toThrow();
    start(preview().token);
    expect(f.store.card(f.a.id).title).toBe('Changed during preparation');
    expect(spawned).not.toHaveBeenCalled();
  } finally { engine.rounds.dispose(); }
});

it('does not renew an approval during a live session or after the workflow is cancelled', () => {
  const f = setup();
  const runId = applyWorkflowPlan(f.store, f.input());
  f.release(f.a);
  const session = f.store.createSession({ cardId: f.a.id, agentId: f.store.agents()[0]!.id });
  const during = f.confirm();
  expect(() => confirmManualPlanResult(f.store, during)).toThrow();
  f.store.finishSession(session.id, 'exited', 0);
  expect(() => confirmManualPlanResult(f.store, during)).toThrow();
  const receipt = f.confirm();
  const scope = { projectId: f.projectId, runId };
  const preview = endWorkflowPlanRun(f.store, { ...scope, action: 'preview' });
  endWorkflowPlanRun(f.store, { ...scope, action: 'end', token: preview.token, confirmed: true });
  expect(() => confirmManualPlanResult(f.store, receipt)).toThrow();
});

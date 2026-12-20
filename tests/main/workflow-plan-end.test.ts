import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { WorkflowEngine } from '../../src/main/workflows';
import { endWorkflowPlanRun } from '../../src/main/workflow-plan-end';
import { DONE_MARKER, type SessionRunner } from '../../src/main/cli';
import { holdSessionUntilExit, releaseExitedSession } from '../../src/main/local-session-occupancy';
import { cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'plan-end-'));
  const file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { force: true, recursive: true, maxRetries: 3 }); });
  const projectId = store.createProject({ name: 'Local', path: root }).id;
  const [todo, working] = store.snapshot(projectId).columns;
  const agent = store.saveAgent({ name: 'Build', kind: 'custom', command: 'synthetic', args: ['{prompt}'],
    enabled: true, model: null, role: 'coding' });
  const manual = { columnId: working!.id, instruction: 'Check the result', role: null, requireApproval: false };
  const automated = { ...manual, agentId: agent.id, role: 'coding' as const };
  const tasks = [
    { id: 'a', title: 'Source', after: [], description: '', steps: [manual] },
    { id: 'b', title: 'Middle', after: ['a'], description: '', steps: [automated, manual] },
    { id: 'c', title: 'Dependent', after: ['b'], description: '', steps: [manual] },
  ];
  const plan = saveWorkflowPlan(store, { projectId, plan: { name: 'Sample', tasks }, previous: null });
  const card = (name: string) => store.createCard({ projectId, columnId: todo!.id, title: name });
  const extra = card('External'), child = card('Last card'), observer = card('Observer');
  const input = { ...plan, requestId: 'original', bindings: tasks.map(task => ({
    taskId: task.id, card: task.id === 'c' ? child : null,
  })) };
  const runId = applyWorkflowPlan(store, input);
  const scope = { projectId, runId };
  const flow = (title: string) => store.snapshot(projectId).workflows.find(f => f.plan?.runId === runId && f.plan.task === title)!;
  const start = vi.fn(({ cardId, agentId }: { cardId: string; agentId: string }) => reserveCardSession(store, { cardId, agentId }));
  const engine = new WorkflowEngine(store, { start } as unknown as SessionRunner);
  const run = (title: string) => engine.setState({ id: flow(title).id, state: 'running' });
  setCardRunDependencies(store, { cardId: child.id, prerequisiteCardIds: [extra.id] });
  setCardRunDependencies(store, { cardId: observer.id, prerequisiteCardIds: flow('Middle').cardIds });
  const prepare = () => {
    run('Source'); run('Source');
    run('Middle');
    const session = store.activeSessionForProject(projectId)!;
    store.appendOutput(session.id, DONE_MARKER);
    engine.onSessionFinished(store.finishSession(session.id, 'exited', 0));
    expect(flow('Middle').pauseReason).toBe('manual');
  };
  const preview = () => endWorkflowPlanRun(store, { ...scope, action: 'preview' });
  const end = (token: string) => endWorkflowPlanRun(store, { ...scope, action: 'end', token, confirmed: true });
  const reopen = () => { store.close(); store = new StudioStore(file); };
  return { get store() { return store; }, flow, scope, child, observer, extra, start, run, engine, agent, input, prepare, preview, end, reopen };
}

it('releases unfinished cards only, keeps other gates and session receipts, and allows a new run after restart', () => {
  const f = fixture();
  expect(f.preview).toThrow();
  f.prepare();
  const { projectId } = f.scope;
  const read = () => ['cards','sessions','workflow_progress','workflow_plan_members','workflow_step_approvals',
    'card_run_dependencies','card_column_events','session_card_revisions'].map(table =>
    f.store.db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all());
  const source = f.flow('Source'), middle = f.flow('Middle'), before = read();
  expect(cardRunGate(f.store, f.observer.id).dependencies[0]?.status).toBe('workflow');
  expect(cardRunGate(f.store, f.child.id).blockers.some(item => item.includes('Middle'))).toBe(true);
  const view = f.preview();
  expect(view).toMatchObject({ completed: 1, endedAt: null, releases: [
    { title: 'Middle', remaining: 1, predecessors: ['Source'], kept: 0 },
    { title: 'Last card', remaining: 1, predecessors: ['Middle'], kept: 1 },
  ] });
  expect(read()).toEqual(before);
  expect(f.flow('Middle')).toEqual(middle);
  expect(f.end(view.token).endedAt).toBeTruthy();
  expect(() => f.end(view.token)).toThrow();
  expect(() => f.run('Middle')).toThrow('beendet');
  expect(() => f.store.setWorkflowState(middle.id, 'running')).toThrow();
  expect(() => f.engine.rounds.request({ ...f.scope, action: 'preview', limits: {
    endAt: new Date(Date.now() + 60_000).toISOString(), maxStarts: 4, approveSteps: false, continueIndependent: false,
  } })).toThrow('beendet');
  f.reopen();
  expect(f.flow('Source')).toEqual(source);
  expect(f.flow('Middle').state).toBe('cancelled');
  expect(f.flow('Dependent').state).toBe('cancelled');
  expect(read()).toEqual(before);
  const gate = cardRunGate(f.store, f.child.id);
  expect(gate.blockers.some(item => item.includes('Middle'))).toBe(false);
  expect(gate.dependencies).toMatchObject([{ prerequisiteCardId: f.extra.id, status: 'blocked' }]);
  expect(cardRunGate(f.store, f.observer.id).dependencies[0]?.status).toBe('workflow');
  expect(f.store.queueCandidates(projectId).some(card => card.id === f.child.id)).toBe(true);
  expect(applyWorkflowPlan(f.store, { ...f.input, requestId: 'replacement' })).toBe('replacement');
  expect(f.start).toHaveBeenCalledTimes(1);
});

it('refuses stale, replayed, expired or unconfirmed consent and binds the preview to this app lifetime', () => {
  const f = fixture();
  f.prepare();
  const preview = f.preview();
  expect(() => endWorkflowPlanRun(f.store, { ...f.scope, action: 'end', token: preview.token, confirmed: false as true })).toThrow();
  expect(() => f.end('fake')).toThrow();
  f.store.updateCard({ id: f.child.id, title: 'Changed' });
  expect(() => f.end(preview.token)).toThrow('erneut');
  const expiry = f.preview();
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 181_000);
  try { expect(() => f.end(expiry.token)).toThrow('erneut'); }
  finally { now.mockRestore(); }
  const restart = f.preview();
  f.reopen();
  expect(() => f.end(restart.token)).toThrow('erneut');
  expect(f.flow('Middle').pauseReason).toBe('manual');
  expect(f.flow('Dependent').state).toBe('draft');
});

it('refuses release under a queued or active round and invalidates a preview when that round finishes', () => {
  const f = fixture();
  f.prepare();
  const { projectId, runId } = f.scope;
  const queue = f.store.projectQueue(projectId);
  f.store.saveProjectQueue({ ...queue, state: 'paused', pauseReason: 'Test' });
  expect(f.preview).toThrow('Warteschlange');
  f.store.saveProjectQueue(queue);
  const old = f.preview();
  f.store.db.prepare(`INSERT INTO workflow_rounds (id, project_id, run_id, started_at, limits_json)
    VALUES ('round', ?, ?, ?, '{}')`).run(projectId, runId, new Date().toISOString());
  expect(f.preview).toThrow('Arbeitsrunde');
  f.store.db.prepare(`UPDATE workflow_rounds SET ended_at=?, reason='stopped' WHERE id='round'`).run(new Date().toISOString());
  expect(() => f.end(old.token)).toThrow('erneut');
  expect(f.end(f.preview().token).endedAt).toBeTruthy();
});

it('checks new activity at confirmation and waits for a real exit after stop', () => {
  const f = fixture();
  f.prepare();
  const view = f.preview();
  const session = f.store.createSession({ cardId: f.extra.id, agentId: f.agent.id });
  expect(() => f.end(view.token)).toThrow('laufende');
  holdSessionUntilExit(f.store.db, session.id);
  f.store.finishSession(session.id, 'stopped', null);
  expect(f.preview).toThrow('laufende');
  releaseExitedSession(f.store.db, session.id);
  expect(() => f.end(view.token)).toThrow('erneut');
  const ticket = f.preview();
  f.run('Middle');
  expect(() => f.end(ticket.token)).toThrow('erneut');
  expect(f.end(f.preview().token).releases.map(item => item.title)).toEqual(['Last card']);
  expect(f.flow('Middle').state).toBe('done');
});

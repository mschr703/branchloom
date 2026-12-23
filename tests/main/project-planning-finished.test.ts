import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { EventNotices, type EventNoticeDevice } from '../../src/main/event-notices';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import type { PlanningScope, ProjectPlanningState } from '../../src/shared/project-planning';

afterEach(() => { vi.useRealTimers(); });

/** An agent that answers when the test says so. Everything in this project is invented. */
function fixture(remote: object = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-planning-finished-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic harbour', path: root });
  store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Secret card' });
  const agentId = store.saveAgent({ kind: 'codex', name: 'Planung', enabled: true, command: 'codex', args: [], model: null }).id;
  const answers: { finish: () => void; fail: () => void }[] = [];
  const run: PlannerRunner = (_agent, signal, _schema, prompt, parse) => new Promise((resolve, reject) => {
    const { items } = JSON.parse(prompt.split('\n').find(line => line.startsWith('{"goal"'))!) as { items: { n: number }[] }, all = items.map(item => item.n);
    signal.addEventListener('abort', () => reject(Error('stopped')));
    answers.push({ fail: () => reject(Error('Synthetic failure')), finish: () => resolve(parse({
      groups: [{ name: 'Secret package', items: all, reason: 'Synthetic', priority: 'high', role: 'code', reviewer: 'none' }], links: [], duplicates: [],
      triage: { task: all, concept: [], reference: [], mixed: [], unclear: [], now: [] } })) });
  });
  const done = vi.fn(), service = new ProjectPlanningService(store, remote as never, undefined, run, done);
  onTestFinished(() => { service.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const start = async (scope: PlanningScope = { projectId: project.id }) => {
    const { digest } = await service.handle({ ...scope, action: 'read' });
    const plan = await service.handle({ ...scope, action: 'start', agentId, goal: 'Secret goal', digest, confirmed: true });
    await vi.waitFor(() => expect(answers.length).toBeGreaterThan(0));
    return plan;
  };
  const settle = async (plan: ProjectPlanningState, how: 'finish' | 'fail' = 'finish', scope: PlanningScope = { projectId: project.id }) => {
    let state = plan;
    answers.at(-1)![how]();
    // A failed call is repeated once.
    for (let calls = answers.length; state.status === 'running'; state = await service.handle({ ...scope, action: 'status', jobId: plan.jobId! })) {
      await new Promise(resolve => setTimeout(resolve, 5));
      if (answers.length > calls) { calls = answers.length; answers.at(-1)![how](); }
    }
    return state;
  };
  const notify = vi.fn<EventNoticeDevice['notify']>(), signal = vi.fn();
  const notices = new EventNotices(store, root, { notify, signal, focused: () => false });
  notices.follow(() => service.finished());
  onTestFinished(() => notices.dispose());
  done.mockImplementation(() => notices.look());
  const listen = () => notices.save({ events: { plan: { notify: true, sound: 'off' }, crash: { notify: true, sound: 'off' } } });
  return { root, store, project, agentId, service, start, settle, done, notices, notify, listen };
}

it('announces a finished proposal of the manager once, without a word from the goal, the cards or the answer', async () => {
  const f = fixture();
  f.listen();
  const plan = await f.start();
  f.notices.look();
  expect(f.service.finished()).toEqual([]);
  expect(f.notify).not.toHaveBeenCalled();
  expect((await f.settle(plan)).status).toBe('ready');
  f.notices.look(); f.notices.look();
  expect(f.done).toHaveBeenCalledTimes(1);
  expect(f.notify).toHaveBeenCalledTimes(1);
  expect(f.notify.mock.lastCall!.slice(0, 2)).toEqual([{ title: 'Plan ist fertig', body: 'In Branchloom ansehen.' },
    { kind: 'proposal', id: `proposal:${plan.jobId}`, projectId: f.project.id, sourceId: 'board' }]);
  const { recent } = f.notices.status();
  expect(recent).toMatchObject([{ kind: 'plan', projectName: 'Synthetic harbour', title: '' }]);
  expect(JSON.stringify([recent, f.service.finished()])).not.toMatch(/Secret/);
});

it.each(['apply', 'discard'] as const)('takes a proposal off the list after %s', async action => {
  const f = fixture();
  f.listen();
  const plan = await f.settle(await f.start());
  expect(f.notices.status().recent).toHaveLength(1);
  const scope = { projectId: f.project.id, jobId: plan.jobId! };
  await f.service.handle(action === 'discard' ? { ...scope, action } : { ...scope, action, digest: plan.digest, reorder: false, confirmed: true,
    edits: plan.suggestions.map(({ id, priority }) => ({ id, priority, after: [] })) });
  expect(f.notices.status().recent).toEqual([]);
});

it('says nothing about a plan that a person stopped or that failed', async () => {
  const f = fixture();
  f.listen();
  const plan = await f.start();
  await f.service.handle({ projectId: f.project.id, action: 'stop', jobId: plan.jobId! });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(f.service.finished()).toEqual([]);
  await f.service.handle({ projectId: f.project.id, action: 'discard', jobId: plan.jobId! });
  expect((await f.settle(await f.start(), 'fail')).status).toBe('failed');
  f.notices.look();
  expect([f.service.finished(), f.done.mock.calls, f.notify.mock.calls]).toEqual([[], [], []]);
});

it('does not announce a proposal that was already there, of a muted agent or too old to be confirmed', async () => {
  const f = fixture();
  await f.settle(await f.start());
  f.listen();
  f.notices.look();
  expect(f.notify).not.toHaveBeenCalled();
  expect(f.service.finished()).toHaveLength(1);
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61 * 60_000 });
  expect(f.service.finished()).toEqual([]);

  vi.useRealTimers();
  const muted = fixture();
  muted.listen();
  muted.notices.save({ mutedAgentIds: [muted.agentId] });
  await muted.settle(await muted.start());
  muted.notices.look();
  expect(muted.notify).not.toHaveBeenCalled();
});

it.each([['names the project', 'Synthetic ferry'], ['works without its name', '']])('announces the ideas of a team project and %s', async (_case, projectName) => {
  const projectId = '11111111-1111-4111-8111-111111111111', team = { workspaceId: '22222222-2222-4222-8222-222222222222', expectedMemberId: '33333333-3333-4333-8333-333333333333' };
  const workspace = vi.fn(async () => { if (!projectName) throw Error('offline'); return { projects: [{ id: projectId, name: projectName }] }; });
  const f = fixture({ workspace, checkProjectPlanning: async () => undefined, projectPlanning: async () => {
    const data = projectPlanningData(f.store, f.project.id, { action: 'read' });
    return { ...data, ideaColumns: data.boardColumns!.map(({ id, name }) => ({ id, name })), cards: data.cards.map(card => ({ ...card, columnId: 'ideas' })) };
  } });
  f.listen();
  const scope = { projectId, team, source: 'ideas' as const }, read = await f.service.handle({ ...scope, action: 'read' });
  const plan = await f.service.handle({ ...scope, action: 'start', agentId: f.agentId, goal: '', digest: read.digest, confirmed: true, ideaIds: read.cards.map(card => card.id) });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect((await f.settle(plan, 'finish', scope)).status).toBe('ready');
  expect(f.notify.mock.lastCall![1]).toEqual({ kind: 'proposal', id: `proposal:${plan.jobId}`, projectId, sourceId: 'ideas', team });
  expect(f.notices.status().recent.map(item => item.projectName)).toEqual([projectName]);
  expect(workspace).toHaveBeenCalledWith(team.workspaceId);
});

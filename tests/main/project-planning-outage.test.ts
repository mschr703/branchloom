import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { StudioStore } from '../../src/main/store';
import { TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';
import type { PlanningInventory } from '../../src/shared/project-planning';
import { teamOutage } from '../../src/shared/team-outage';

const silence = new Error(teamOutage('https://team.example/cloud')), restart = new Error('Coordinator request failed (HTTP 502).');
const denied = new TeamRemoteAccessDeniedError(403), changed = new Error('Team data changed. Reload before retrying.');

/** One group for everything it was asked, or one task for a plan from ideas. */
function answerTo(prompt: string) {
  const line = prompt.split('\n').find(text => text.startsWith('{"goal"'));
  if (!line) return { concept: 'Railway', question: '', tasks: [{ key: 'seat', title: 'Take a seat', result: 'A seat is taken', test: 'Sit down', after: [], later: false, priority: 'high', role: 'code' }] };
  const all = (JSON.parse(line).items as { n: number }[]).map(item => item.n);
  return { groups: [{ name: `From ${all[0]}`, reason: 'Test', priority: 'high', role: 'code', reviewer: 'none', items: all }], links: [], duplicates: [],
    triage: { task: all, concept: [], reference: [], mixed: [], unclear: [], now: [] } };
}

/** A shared project with a clock of its own. The team server and the paid model are simulated. */
function fixture(cards = 100) {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const root = mkdtempSync(join(tmpdir(), 'planning-outage-')), store = new StudioStore(join(root, 'test.sqlite'));
  const agent = store.saveAgent({ kind: 'codex', name: 'Manager', command: 'codex', args: [], enabled: true, model: 'test-model' });
  const scope = { projectId: store.createProject({ name: 'Railway', path: root }).id, team: { workspaceId: randomUUID(), expectedMemberId: randomUUID() } };
  const inventory: PlanningInventory = { digest: 'first', excluded: { completed: 0, locked: 0, archived: 0 }, canPlan: true, canApply: true,
    cards: Array.from({ length: cards }, (_, i) => ({ id: randomUUID(), title: `Station ${i + 1}`, columnId: 'todo', column: 'To do', after: [], priority: 'none' })) };
  /** What the team server says to the question whether everything still holds. */
  const server: { says?: Error; takes?: Promise<void> } = {}, calls: { signal: AbortSignal; answer: () => void }[] = [];
  const run: PlannerRunner = (_agent, signal, _schema, prompt, parse) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
    calls.push({ signal, answer: () => resolve(parse(answerTo(prompt))) });
  });
  const service = new ProjectPlanningService(store, { projectPlanning: async () => inventory,
    checkProjectPlanning: async () => { await server.takes; if (server.says) throw server.says; } }, undefined, run);
  onTestFinished(() => { vi.useRealTimers(); service.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1_000);
  let jobId = '';
  const start = async () => {
    jobId = (await service.handle({ ...scope, action: 'start', agentId: agent.id, confirmed: true, digest: 'first', goal: 'Order' })).jobId!;
    await seconds(0);
  };
  const draft = async () => {
    const ideas = { ...scope, source: 'ideas' as const, ideaIds: [] }, requestId = randomUUID(), { digest, recipients } = await service.handle({ ...ideas, action: 'prepareTasks' });
    const plan = service.handle({ ...ideas, action: 'draftTasks', confirmed: true, requestId, digest, agentId: agent.id, recipient: recipients![agent.id]!, text: 'A train ride', message: '' });
    await seconds(0);
    return { plan, stop: () => service.handle({ ...scope, source: 'ideas', action: 'stopTasks', requestId }) };
  };
  /** What the window reads when it asks how far the plan is. */
  const look = async (action: 'status' | 'stop' = 'status') => {
    const { status, error, covered, completed, suggestions } = await service.handle({ ...scope, action, jobId });
    return { status, error, covered, completed, planned: suggestions.length };
  };
  return { service, server, calls, seconds, start, draft, look };
}

it('finishes a plan of several calls although the team server is silent for minutes', async () => {
  const f = fixture();
  await f.start();
  f.server.says = silence;
  await f.seconds(60);
  // The call that already runs goes on, and an open window keeps showing it.
  expect(await f.look()).toMatchObject({ status: 'running' });
  expect(f.calls.map(call => call.signal.aborted)).toEqual([false]);
  f.calls[0]!.answer();
  f.server.says = restart;
  await f.seconds(120);
  // No further text goes out before the server has confirmed that everything still holds.
  expect(f.calls).toHaveLength(1);
  expect(await f.look()).toMatchObject({ status: 'running', covered: 80 });
  f.server.says = undefined;
  await f.seconds(5);
  f.calls[1]!.answer();
  await f.seconds(5);
  f.server.says = silence;
  f.calls[2]!.answer();
  await f.seconds(120);
  expect(await f.look()).toMatchObject({ status: 'running', planned: 0 });
  f.server.says = undefined;
  await f.seconds(5);
  expect(await f.look()).toMatchObject({ status: 'ready', completed: 3, planned: 100 });
  expect(f.calls).toHaveLength(3);
});

it('gives up after five minutes without an answer, and says that the team server is the reason', async () => {
  const f = fixture();
  await f.start();
  f.calls[0]!.answer();
  f.server.says = silence;
  await f.seconds(290);
  expect(await f.look()).toMatchObject({ status: 'running' });
  await f.seconds(20);
  expect(await f.look()).toMatchObject({ status: 'failed', error: 'offline', planned: 0 });
  expect(f.calls).toHaveLength(1);
  expect(f.service.busy).toBe(false);
});

it.each([['a lost access', denied], ['a changed board', changed]])('ends at once on %s, during a call and while it waits', async (_, refusal) => {
  const f = fixture();
  await f.start();
  f.server.says = refusal;
  await f.seconds(4);
  expect(f.calls[0]!.signal.aborted).toBe(true);
  expect(await f.look()).toMatchObject({ status: 'stale', error: 'changed' });
  f.server.says = undefined;
  await f.start();
  f.calls[1]!.answer();
  f.server.says = silence;
  await f.seconds(60);
  expect(await f.look()).toMatchObject({ status: 'running' });
  f.server.says = refusal;
  await f.seconds(4);
  expect(await f.look()).toMatchObject({ status: 'stale', error: 'changed' });
  expect(f.calls).toHaveLength(2);
});

it('tells an open window at once that the server refuses', async () => {
  const f = fixture();
  await f.start();
  f.server.says = denied;
  expect(await f.look()).toMatchObject({ status: 'stale', error: 'changed' });
  expect(f.calls[0]!.signal.aborted).toBe(true);
});

it('ends at once for the person who stops it, between two questions to the server and during one', async () => {
  const f = fixture();
  await f.start();
  f.calls[0]!.answer();
  f.server.says = silence;
  await f.seconds(61);
  expect(await f.look('stop')).toMatchObject({ status: 'stopped' });
  await f.seconds(0);
  expect(f.service.busy).toBe(false);
  f.server.says = undefined;
  await f.start();
  let givesUp!: () => void;
  f.server.takes = new Promise(done => { givesUp = done; });
  f.calls[1]!.answer();
  await f.seconds(0);
  expect(await f.look('stop')).toMatchObject({ status: 'stopped' });
  f.server.says = silence;
  givesUp();
  await f.seconds(0);
  expect(f.service.busy).toBe(false);
  expect(f.calls).toHaveLength(2);
});

it('says that the time is over instead of calling the plan stopped', async () => {
  const f = fixture(1);
  await f.start();
  await f.seconds(45 * 60);
  expect(f.calls[0]!.signal.aborted).toBe(true);
  expect(await f.look()).toMatchObject({ status: 'failed', error: 'timeout', planned: 0 });
});

it('keeps a plan from ideas while the team server is silent, during the call and at the end', async () => {
  const f = fixture(), { plan } = await f.draft();
  f.server.says = silence;
  await f.seconds(60);
  expect(f.calls[0]!.signal.aborted).toBe(false);
  f.calls[0]!.answer();
  await f.seconds(120);
  expect(f.service.busy).toBe(true);
  f.server.says = undefined;
  await f.seconds(5);
  expect(await plan).toMatchObject({ status: 'ready', taskPlan: { tasks: [{ title: 'Take a seat' }] } });
});

it('gives up a plan from ideas after five minutes, or at once when the server refuses or the person stops it', async () => {
  const f = fixture();
  for (const [end, result] of [['silence', { status: 'failed', error: 'offline' }], ['refusal', { status: 'stopped' }], ['person', { status: 'stopped' }]] as const) {
    const { plan, stop } = await f.draft();
    f.calls.at(-1)!.answer();
    f.server.says = silence;
    await f.seconds(290);
    expect(f.service.busy).toBe(true);
    if (end === 'refusal') f.server.says = denied;
    if (end === 'person') await stop();
    await f.seconds(end === 'person' ? 0 : 20);
    expect(f.service.busy).toBe(false);
    const given = await plan;
    expect(given).toMatchObject(result);
    expect(given.taskPlan).toBeUndefined();
    f.server.says = undefined;
  }
});

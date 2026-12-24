import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { applyWorkflowPlan, saveWorkflowPlan, workflowPlans } from '../../src/main/workflow-plan';
import { WorkflowPlanSuggestions } from '../../src/main/workflow-plan-suggestion';
import type { WorkflowSuggestionInput } from '../../src/shared/workflow-plan';

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-suggestion-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const projectId = store.createProject({ name: 'Private project name', path: root }).id;
  writeFileSync(join(root, 'README.md'), 'Private readme');
  const columns = store.snapshot(projectId).columns;
  store.createCard({ projectId, title: 'Private card title', description: 'Private body', columnId: columns[0]!.id });
  const agent = store.saveAgent({ name: 'Private profile', kind: 'codex', command: 'codex', args: [], enabled: true, model: null });
  const coder = store.saveAgent({ name: 'Private coding', kind: 'custom', command: process.execPath, args: ['{prompt}'],
    enabled: true, model: null, role: 'coding' });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'test-model', effort: 'high' });
  const team = { workspaceId: randomUUID(), expectedMemberId: randomUUID() };
  const session = { memberId: team.expectedMemberId, fingerprint: 'Private session' };
  const workspace = { member: { id: session.memberId, role: 'admin' }, projects: [{ id: projectId, canManageTask: true, canAcceptPlan: true }] };
  const board = { supportsWorkflowPlans: true, projectPauseState: 'active', cards: [{ title: 'Private team card' }],
    columns: ['Design', 'Test', 'Private automatic'].map((name, i) => ({ id: randomUUID(), name, startsAgent: i === 2 })) };
  const remote = { workspace: vi.fn(async () => workspace), board: vi.fn(async () => board),
    checkoutSession: vi.fn(async (_id: string, expected?: typeof session) => {
      if (expected && expected.fingerprint !== session.fingerprint) throw Error();
      return { ...session };
    }) };
  const input: WorkflowSuggestionInput = { projectId, language: 'en', requestId: randomUUID(), request: 'Design and test product filters.' };
  const coding = { column: 1, role: 'coding', instruction: 'Show matching products' };
  const check = { column: 2, role: 'testing', instruction: 'Verify the results' };
  const answer = { name: 'Product filters', tasks: [
    { title: 'API', description: 'Return matching products', after: [], steps: [coding, check] },
    { title: 'Controls', description: 'Design filter controls', after: [], steps: [coding] },
    { title: 'Integrate', description: 'Connect the controls to the API', after: [1, 2], steps: [check] },
    { title: 'Copy', description: 'Explain the filters', after: [], steps: [check] },
  ], acceptance: { title: 'Accept', column: 2, instruction: 'Select red and verify only red products appear' } };
  type Review = NonNullable<ConstructorParameters<typeof WorkflowPlanSuggestions>[2]>;
  const review = vi.fn<Review>(async (_agent, _signal, _schema, _prompt, validate) => validate(answer));
  const service = new WorkflowPlanSuggestions(store, remote as unknown as ConstructorParameters<typeof WorkflowPlanSuggestions>[1], review);
  return { store, columns, agent, coder, input, team, remote, session, workspace, board, answer, review, service };
}

it('asks Claude Code when it is the workflow agent, also at the highest level without a model', async () => {
  const { store, input, service, review } = setup();
  const claude = store.saveAgent({ name: 'Second profile', kind: 'claude', command: 'claude', args: [], enabled: true, model: null });
  store.saveWorkflowAgentSettings({ agentId: claude.id, model: null, effort: 'xhigh' });
  expect((await service.suggest(input)).status).toBe('ready');
  const [agent, , , , , , , effort] = review.mock.calls[0]!;
  expect([agent.id, agent.model, effort]).toEqual([claude.id, null, 'xhigh']);
  store.saveAgent({ ...claude, args: ['--extra'] });
  expect((await service.suggest(input)).status).toBe('profile');
  expect(review).toHaveBeenCalledOnce();
});

it('plans independent cards, per-card routes, a join and a final manual gate without writing or starting anything', async () => {
  const { store, columns, input, coder, service, review, answer } = setup();
  const usage = { inputTokens: 1270, outputTokens: 40, cachedInputTokens: 1024 };
  review.mockImplementationOnce(async (_agent, _signal, _schema, _prompt, validate, onUsage) => {
    onUsage?.(usage);
    return validate(answer);
  });
  const result = await service.suggest(input);
  const [agent, , schema, prompt, , , , effort] = review.mock.calls[0]!;
  expect(agent.model).toBe('test-model');
  expect(effort).toBe('high');
  expect(prompt).not.toContain('Private');
  expect(prompt).not.toContain(input.projectId);
  expect(prompt).not.toContain(columns[0]!.id);
  expect(prompt).toContain(input.request);
  expect(JSON.stringify(schema)).not.toContain('agentId');
  if (result.status !== 'ready') throw Error(result.status);
  const { tasks } = result.plan;
  expect(result.usage).toEqual({ name: 'Private profile', kind: 'codex', role: 'planning', tokens: usage });
  expect(result.unassigned?.map(item => [item.role, item.step])).toEqual([['testing', 1], ['testing', 0], ['testing', 0]]);
  expect(JSON.stringify(result.plan)).not.toContain('Private profile');
  expect(tasks.map(task => task.after)).toEqual([[], [], [tasks[0]!.id, tasks[1]!.id], [], [tasks[2]!.id, tasks[3]!.id]]);
  expect(tasks[0]!.steps[0]).toMatchObject({ columnId: columns[0]!.id, agentId: coder.id, requireApproval: true });
  expect(tasks[0]!.steps[1]).toMatchObject({ columnId: columns[1]!.id, role: null, requireApproval: false });
  expect(tasks[4]!.steps).toEqual([{ columnId: columns[1]!.id, role: null, requireApproval: false,
    instruction: 'Select red and verify only red products appear' }]);
  const { projectId } = input;
  expect(workflowPlans(store, projectId)).toEqual([]);
  expect(store.snapshot(projectId).cards).toHaveLength(1);
  const saved = saveWorkflowPlan(store, { projectId, previous: null, plan: result.plan });
  expect(workflowPlans(store, projectId)[0]?.tasks).toEqual(tasks);
  expect(store.snapshot(projectId).workflows).toHaveLength(0);
  applyWorkflowPlan(store, { ...saved, requestId: randomUUID(), bindings: tasks.map(task => ({ taskId: task.id, card: null })) });
  const { workflows, sessions } = store.snapshot(projectId);
  expect(workflows).toHaveLength(5);
  expect(workflows.every(w => w.state === 'draft')).toBe(true);
  expect(workflows.find(w => w.plan?.task === 'Accept')?.plan?.after).toHaveLength(2);
  expect(sessions).toHaveLength(0);
});

it('sends opted-in titles without IDs and rejects unknown, duplicate or stale model matches', async () => {
  const f = setup();
  const input = { ...f.input, includeTitles: true as const };
  const card = f.store.snapshot(input.projectId).cards[0]!;
  const answer = { ...f.answer, tasks: f.answer.tasks.map((task, i) => ({ ...task, existing: i ? 0 : 1 })) };
  f.review.mockImplementation(async (_agent, _signal, _schema, _prompt, validate) => validate(answer));
  const result = await f.service.suggest(input);
  expect(result.status).toBe('ready');
  if (result.status !== 'ready') throw Error(result.status);
  expect(result.board).toEqual({ matches: [{ cardId: card.id, title: card.title, taskId: result.plan.tasks[0]!.id }], count: 1, partial: false });
  const prompt = f.review.mock.calls[0]![3];
  expect(prompt).toContain(card.title);
  expect(prompt).not.toContain(card.id);
  expect(prompt).not.toMatch(/Private body|readme|Private project name/i);
  expect(JSON.stringify(result.plan)).not.toContain(card.id);
  answer.tasks[1]!.existing = 2;
  expect(await f.service.suggest(input)).toEqual({ status: 'failed' });
  answer.tasks[1]!.existing = 1;
  expect(await f.service.suggest(input)).toEqual({ status: 'failed' });
  answer.tasks[1]!.existing = 0;
  f.review.mockImplementationOnce(async (_agent, _signal, _schema, _prompt, validate) => {
    f.store.createCard({ projectId: input.projectId, title: 'New card', description: '', columnId: f.columns[0]!.id });
    return validate(answer);
  });
  expect(await f.service.suggest(input)).toEqual({ status: 'changed' });
});

it('limits team data to passive column names and never binds a local profile', async () => {
  const f = setup();
  const result = await f.service.suggest({ ...f.input, team: f.team });
  if (result.status !== 'ready') throw Error(result.status);
  expect(f.review.mock.calls[0]![3]).not.toContain('Private');
  expect(f.review.mock.calls[0]![3]).toContain('Design');
  expect(f.remote.board).toHaveBeenCalledTimes(2);
  expect(result.plan.tasks[0]!.steps[0]).toMatchObject({ role: 'coding', requireApproval: true, columnId: f.board.columns[0]!.id });
  expect(JSON.stringify(result.plan)).not.toMatch(/agentId|useWorktree/);
  expect(workflowPlans(f.store, f.input.projectId)).toHaveLength(0);
});

it('fails closed on automatic columns, foreign fields, cycles, unknown roles, unsafe replies and wrong cardinality', async () => {
  const f = setup();
  const input = { ...f.input, team: f.team };
  const bad = { ...f.answer.tasks[0]!.steps[0]! };
  for (const patch of [{ column: 3 }, { role: 'admin' }, { agentId: f.agent.id }, { requireApproval: false }, { useWorktree: true },
    { instruction: 'sk-' + 'x'.repeat(30) }]) {
    f.answer.tasks[0]!.steps[0] = { ...bad, ...patch };
    expect(await f.service.suggest(input)).toEqual({ status: 'failed' });
  }
  f.answer.tasks[0]!.steps[0] = bad;
  for (const after of [[1, 1], [4], [3], [0], [1.5]]) {
    f.answer.tasks[2]!.after = after;
    expect(await f.service.suggest(input)).toEqual({ status: 'failed' });
  }
  f.answer.tasks.length = 1;
  expect(await f.service.suggest(input)).toEqual({ status: 'failed' });
});

it('rejects unsafe goals, unsupported profiles, paused projects and readers before invoking any CLI', async () => {
  const f = setup();
  const input = { ...f.input, team: f.team };
  expect(await f.service.suggest({ ...input, request: 'sk-' + 'w'.repeat(30) })).toEqual({ status: 'invalid' });
  f.board.projectPauseState = 'paused';
  expect(await f.service.suggest(input)).toEqual({ status: 'changed' });
  f.board.projectPauseState = 'active';
  f.workspace.member.role = 'developer';
  expect(await f.service.suggest(input)).toEqual({ status: 'changed' });
  f.store.saveAgent({ ...f.agent, args: ['--custom-options'] });
  expect(await f.service.suggest(f.input)).toEqual({ status: 'profile' });
  expect(f.review).not.toHaveBeenCalled();
});

it('discards late results after cancellation, changes of access, session rotation or column changes', async () => {
  const f = setup();
  for (const change of [() => f.session.fingerprint += '!', () => f.board.columns[0]!.name += '!',
    () => f.workspace.projects[0]!.canManageTask = false]) {
    f.review.mockImplementationOnce(async (_agent, _signal, _schema, _prompt, validate) => { change(); return validate(f.answer); });
    expect(await f.service.suggest({ ...f.input, team: f.team })).toEqual({ status: 'changed' });
  }
  f.review.mockImplementationOnce(async (_agent, signal, _schema, _prompt, validate) => {
    f.service.cancel(randomUUID());
    expect(signal.aborted).toBe(false);
    f.service.cancel(f.input.requestId);
    expect(signal.aborted).toBe(true);
    return validate(f.answer);
  });
  expect(await f.service.suggest(f.input)).toEqual({ status: 'cancelled' });
});

it('knows the titles of all 300 team cards and says when the team server gave only a part', async () => {
  const f = setup();
  const cards = Array.from({ length: 300 }, (_, index) => ({ id: randomUUID(), title: 'Shared card ' + (index + 1) }));
  Object.assign(f.board, { cards, truncated: false });
  f.review.mockImplementation(async (_agent, _signal, _schema, _prompt, validate) =>
    validate({ ...f.answer, tasks: f.answer.tasks.map(task => ({ ...task, existing: 0 })) }));
  const input = { ...f.input, team: f.team, includeTitles: true as const };
  expect(await f.service.suggest(input)).toMatchObject({ status: 'ready', board: { count: 300, partial: false } });
  expect(f.remote.board).toHaveBeenLastCalledWith(expect.objectContaining({ cards: 'all' }));
  for (const card of cards) expect(f.review.mock.calls[0]![3]).toContain(`"${card.title}"`);
  Object.assign(f.board, { cards: cards.slice(0, 200), truncated: true });
  expect(await f.service.suggest(input)).toMatchObject({ status: 'ready', board: { count: 200, partial: true } });
  expect(f.review.mock.lastCall![3]).toContain('"partial":true');
});

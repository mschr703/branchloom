import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, onTestFinished, vi } from 'vitest';
import { checkedTaskPlan, type TaskPlan } from '../../src/shared/idea-task-plan';
import { taskPrompt } from '../../src/main/idea-task-plan';
import { saveIdea } from '../../src/main/ideas';
import { StudioStore } from '../../src/main/store';
import { StarterPack } from '../../src/main/starter-pack';
import { cardCriteria, updateCardCriterion } from '../../src/main/card-acceptance';
import { ProjectPlanningService } from '../../src/main/project-planning-service';

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-stages-'));
  const file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  const scope = { projectId: store.createProject({ name: 'Example', path: root }).id, source: 'ideas' } as const;
  const remote = { projectPlanning: vi.fn(), checkProjectPlanning: vi.fn() };
  let service = new ProjectPlanningService(store, remote);
  function close() { service.dispose(); store.close(); }
  onTestFinished(() => { close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const reopen = () => { close(); store = new StudioStore(file); service = new ProjectPlanningService(store, remote); };
  return { scope, remote, get db() { return store; }, get service() { return service; }, reopen };
}
const plan: TaskPlan = {
  concept: 'Take the train', stage: 'Window', question: '', next: ['Cross a bridge'], gaps: ['Destination'], assumptions: [],
  tasks: [{ key: 'seat', title: 'Build window seat', result: 'Sit at the window', test: 'Click the seat', priority: 'high',
    role: 'design', later: false, after: [] }],
};

it('keeps the approved test on each new local card, including a retry after a restart', async () => {
  const f = setup(), { projectId } = f.scope;
  const prepared = await f.service.handle({ ...f.scope, action: 'prepareTasks', ideaIds: [] });
  const pack = () => new StarterPack({ store: f.db, remote: {} as never, boardChanged: () => undefined });
  const cards = [
    { key: 'drinks', title: 'Drink list', description: 'List the drinks', criterion: 'Show the price of water', after: [] },
    { key: 'sum', title: 'Selection total', description: 'Show the sum', criterion: 'Two waters cost twice as much', after: ['drinks'] },
  ];
  const call = { action: 'create' as const, projectId, ordered: true, columnId: prepared.ideaColumns![0]!.id,
    plan: { id: randomUUID(), confirmed: true as const, digest: prepared.digest }, cards };
  const created = await pack().submit(call);
  expect(created.cards).toHaveLength(2);
  const [first, second] = created.cards.map(item => item.cardId!);
  expect(cardCriteria(f.db, first!)).toEqual([expect.objectContaining({ text: cards[0]!.criterion, evidence: [] })]);
  const [criterion] = cardCriteria(f.db, second!);
  expect(criterion?.text).toBe(cards[1]!.criterion);
  updateCardCriterion(f.db, { cardId: second!, criterionId: criterion!.id, text: 'Rounding is exact' });
  f.reopen();
  expect(await pack().submit(call)).toEqual(created);
  expect(cardCriteria(f.db, second!)).toEqual([expect.objectContaining({ id: criterion!.id, text: 'Rounding is exact', evidence: [] })]);
  expect(f.db.snapshot(projectId)).toMatchObject({ criteriaCounts: { [first!]: 1, [second!]: 1 }, sessions: [] });
  expect(f.db.snapshot(projectId).cards).toHaveLength(2);
});

it('refuses the whole confirmed batch for a malformed test before leaving a receipt or a card', async () => {
  const f = setup(), { projectId } = f.scope;
  const prepared = await f.service.handle({ ...f.scope, action: 'prepareTasks', ideaIds: [] });
  const pack = new StarterPack({ store: f.db, remote: {} as never, boardChanged: () => undefined });
  const call = { action: 'create' as const, projectId, ordered: true, columnId: prepared.ideaColumns![0]!.id,
    plan: { id: randomUUID(), confirmed: true as const, digest: prepared.digest }, cards: [
      { key: 'one', title: 'First', description: 'Example', criterion: 'Open a menu', after: [] },
      { key: 'two', title: 'Second', description: 'Example', criterion: '   ', after: ['one'] },
    ] };
  expect(await pack.submit(call)).toEqual({ cards: [], notApplied: true });
  expect(f.db.snapshot(projectId).cards).toEqual([]);
  expect(await pack.taskTransfer({ action: 'read', projectId })).toBeNull();
  expect((await pack.submit({ ...call, cards: [call.cards[0]!] })).cards).toHaveLength(1);
});

it('validates stage metadata and leaves mid-brief requirements intact in every planning mode', () => {
  const text = 'a '.repeat(7900) + 'middle: a red bridge' + ' b'.repeat(7900);
  const args = { text, message: '', source: 'ideas', action: 'draftTasks', confirmed: true, agentId: '', recipient: '',
    digest: '', ideaIds: [], requestId: '' } as const;
  const prompts = (['quick', 'balanced', 'full'] as const).map(depth => taskPrompt({ ...args, depth, ideaIds: [] }));
  expect(new Set(prompts).size).toBe(3);
  expect(prompts[0]).not.toContain('end-to-end acceptance check');
  for (const prompt of prompts.slice(1)) {
    expect(prompt).toContain('independently buildable outcomes');
    expect(prompt).toContain('only that task and its prerequisites');
    expect(prompt).toContain('end-to-end acceptance check');
    expect(prompt).toContain('observable outcome');
  }
  for (const prompt of prompts) {
    expect(prompt).toContain('middle: a red bridge');
    expect(prompt).not.toContain('Prefer 2 to 6');
  }
  expect(checkedTaskPlan(plan)).toEqual(plan);
  for (const bad of [{ tasks: [], question: ' ' }, { gaps: [null] }, { next: [' '] }, { stage: 'hidden\ncommand' }])
    expect(() => checkedTaskPlan({ ...plan, ...bad })).toThrow();
});

it('accepts a whole large stage, reopens it intact and still screens its final task', async () => {
  const f = setup();
  const chosen = { ...f.scope, ideaIds: [] as string[] };
  const key = (i: number) => 't' + String(i).padStart(39, '0');
  const draft = { ...plan, tasks: Array.from({ length: 64 }, (_, i) => ({
    ...plan.tasks[0]!, key: key(i), title: ('Gallery ' + i + ' with a new painting'.repeat(6)).slice(0, 120).trim(),
    result: 'Show the full painting in the gallery. '.repeat(16).slice(0, 600).trim(),
    test: 'Open the door and look at the painting. '.repeat(11).slice(0, 400).trim(),
    after: Array.from({ length: Math.min(i, 8) }, (_, n) => key(i - 1 - n)),
  })) };
  expect(JSON.stringify(draft).length).toBeGreaterThan(100_000);
  const revise = (p: TaskPlan) => taskPrompt({ ...chosen, action: 'draftTasks', confirmed: true, agentId: '', recipient: '',
    digest: '', requestId: '', depth: 'full', text: 'Walk through the museum', message: 'Keep the exhibits', plan: p });
  expect(revise(draft)).toContain(draft.tasks[63]!.title);
  const before = await f.service.handle({ ...chosen, action: 'prepareTasks' });
  const base = { ...chosen, action: 'taskSection', selection: before.taskSelection!, confirmed: true } as const;
  const save = (p: TaskPlan) => f.service.handle({ ...base, operation: 'save', id: randomUUID(),
    section: { text: 'Walk through the museum', plan: p, depth: 'full' } });
  const id = (await save(draft)).taskSavedId!;
  f.reopen();
  expect((await f.service.handle({ ...base, operation: 'open', id })).taskSection?.plan).toEqual(draft);
  expect(() => checkedTaskPlan({ ...draft, tasks: [...draft.tasks,
    { ...plan.tasks[0]!, key: 'overflow', title: 'The exit' }] })).toThrow();
  expect(checkedTaskPlan({ ...plan, question: 'Where is the entrance?', tasks: [] }).tasks).toEqual([]);
  draft.tasks[63]!.test = 'Open /private/local/sample.txt';
  expect(() => revise(draft)).toThrow('Protected draft.');
  await expect(save(draft)).rejects.toThrow();
  expect((await f.service.handle({ ...chosen, action: 'prepareTasks' })).taskSections).toHaveLength(1);
});

it('recovers more than one batch after restart, preserves exact receipts and guards changed selections', async () => {
  const f = setup(), { projectId } = f.scope;
  const note = saveIdea(f.db, { projectId, title: 'Trip', body: 'From the platform', category: 'idea', turns: [] });
  const chosen = { ...f.scope, ideaIds: [note.id] };
  const prepare = () => f.service.handle({ ...chosen, action: 'prepareTasks' });
  const before = await prepare();
  const base = { ...chosen, action: 'taskSection', selection: before.taskSelection!, confirmed: true } as const;
  const save = (version: TaskPlan) => f.service.handle({ ...base, operation: 'save', id: randomUUID(),
    section: { text: 'Private description', plan: version, depth: 'full' } });
  const id = (await save(plan)).taskSavedId!;
  expect(id).toBeTruthy();
  expect((await save(plan)).taskSavedId).toBe(id);
  const next = { ...plan, tasks: Array.from({ length: 10 }, (_, n) => ({ ...plan.tasks[0]!, key: 'k' + n, title: 'Step ' + n })) };
  for (let i = 1; i < 6; i++) await save({ ...next, stage: 'Part ' + i,
    tasks: next.tasks.map(node => ({ ...node, title: node.title + '.' + i })) });
  expect(f.db.snapshot(projectId).cards).toHaveLength(0);
  f.reopen();
  const restored = await prepare();
  expect(restored.taskSections!.reduce((sum, item) => sum + item.count, 0)).toBe(51);
  const open = () => f.service.handle({ ...base, operation: 'open', id });
  expect((await open()).taskSection?.plan).toEqual(plan);
  const checkPlan = () => f.service.handle({ ...chosen, action: 'prepareTasks', checkPlan: { ...plan, stage: 'Revised' } });
  expect((await checkPlan()).taskIdentity?.bound).toBe(false);
  const pack = new StarterPack({ store: f.db, remote: {} as never, boardChanged: () => undefined });
  const transferId = restored.taskSections!.find(item => item.id === id)!.transferId;
  const create = { projectId, action: 'create', columnId: restored.ideaColumns![0]!.id, ordered: true,
    plan: { id: transferId, confirmed: true, digest: restored.digest },
    cards: [{ key: 'seat', title: plan.tasks[0]!.title, description: 'Sit', priority: 'high', after: [] }] } as const;
  await pack.submit({ ...create, cards: [...create.cards].map(item => ({ ...item, after: [] })) });
  await pack.taskTransfer({ action: 'acknowledge', projectId, planId: transferId });
  f.reopen();
  expect((await prepare()).taskSections!.find(item => item.id === id)?.bound).toBe(true);
  await f.service.handle({ ...base, operation: 'remove', id });
  await expect(open()).rejects.toThrow();
  expect((await checkPlan()).taskIdentity).toEqual({ transferId, bound: true, reserved: ['seat'] });
  expect((await save(plan)).taskSections?.find(item => item.id === id)?.bound).toBe(true);
  const other = await f.service.handle({ ...base, operation: 'save', id: randomUUID(),
    section: { text: 'Changed source', plan, depth: 'quick' } });
  expect(other.taskSavedId).not.toBe(id);
  expect(other.taskSections?.find(item => item.id === other.taskSavedId)).toMatchObject({ transferId, bound: true });
  expect(f.db.snapshot(projectId).cards).toHaveLength(1);
  saveIdea(f.db, { ...note, body: 'New requirements' });
  expect((await prepare()).taskSections).toEqual([]);
  await expect(open()).rejects.toThrow();
  await expect(save(plan)).rejects.toThrow();
  const changed = await prepare();
  expect(changed.otherTaskSections).toBe(7);
  const clear = { ...base, selection: changed.taskSelection!, operation: 'clearOthers', id: randomUUID() } as const;
  await expect(f.service.handle({ ...clear, confirmed: false as never })).rejects.toThrow();
  expect((await f.service.handle(clear)).otherTaskSections).toBe(0);
  expect(f.db.snapshot(projectId).cards).toHaveLength(1);
});

it('keeps six adopted tasks distinct from 44 drafts across restart and overlapping approvals', async () => {
  const f = setup(), { projectId } = f.scope;
  const ideaIds = ['Trip', 'Stations'].map(title => saveIdea(f.db,
    { projectId, title, body: 'From the platform', category: 'idea', turns: [] }).id);
  const scope = { ...f.scope, ideaIds };
  const prepare = () => f.service.handle({ ...scope, action: 'prepareTasks' });
  const first = await prepare(), selection = first.taskSelection!;
  const request = { ...scope, action: 'taskSection', selection } as const;
  const batches = Array.from({ length: 5 }, (_, stage) => ({ ...plan, stage: 'Station ' + stage,
    tasks: Array.from({ length: 10 }, (_, n) => ({ ...plan.tasks[0]!, key: 'task' + n, title: 'Stop ' + stage + ' window ' + n })) }));
  const ids = [];
  for (const batch of batches) {
    const saved = await f.service.handle({ ...request, operation: 'save', confirmed: true, id: randomUUID(),
      section: { text: 'Rail trip', plan: batch, depth: 'full' } });
    ids.push(saved.taskSavedId!);
  }
  const transfer = async (version: TaskPlan) => {
    const state = await f.service.handle({ ...scope, action: 'prepareTasks', checkPlan: version });
    return new StarterPack({ store: f.db, remote: {} as never, boardChanged: () => undefined }).submit({
      projectId, action: 'create', columnId: state.ideaColumns![0]!.id, ordered: true,
      plan: { id: state.taskIdentity!.transferId, sourceIds: scope.ideaIds, confirmed: true, digest: state.digest },
      cards: version.tasks.filter(t => !t.later).map(t => ({ key: t.key, title: t.title, description: t.result, after: [] })),
    });
  };
  const original = batches[0]!;
  const partial = { ...original, tasks: original.tasks.map((t, i) => ({ ...t, later: i >= 6 })) };
  const six = await transfer(partial);
  expect(six.cards).toHaveLength(6);
  f.reopen();
  const pack = new StarterPack({ store: f.db, remote: {} as never, boardChanged: () => undefined });
  const read = await pack.taskTransfer({ action: 'read', projectId });
  expect(read).toMatchObject({ state: 'complete', cardIds: six.cards.map(t => t.cardId) });
  await pack.taskTransfer({ action: 'acknowledge', projectId, planId: read!.planId });
  scope.ideaIds.reverse();
  expect((await prepare()).taskSelection).toBe(selection);
  // A stale window tried to send the same items under a different approval, with four new items first.
  expect(await transfer({ ...original, tasks: [...original.tasks].reverse() })).toMatchObject({ notApplied: true });
  const renamed = original.tasks.map((t, i) => ({ ...t, key: 'other' + i }));
  expect(await transfer({ ...original, tasks: renamed })).toMatchObject({ notApplied: true });
  const unrelated = await f.service.handle({ ...scope, ideaIds: [ideaIds[0]!], action: 'prepareTasks', checkPlan: original });
  expect(unrelated.taskIdentity?.reserved).toEqual([]);
  const outstanding = [];
  for (const id of ids) {
    const result = await f.service.handle({ ...request, operation: 'open', id });
    const reserved = result.taskIdentity!.reserved;
    if (id === ids[0]) expect(reserved).toEqual(six.cards.map(t => t.key));
    outstanding.push(...result.taskSection!.plan.tasks.filter(t => !reserved.includes(t.key)));
  }
  expect(outstanding).toHaveLength(44);
  expect(f.db.snapshot(projectId).cards).toHaveLength(6);
  expect(f.db.snapshot(projectId).sessions).toHaveLength(0);
});

it('withholds private stages across team, identity and access changes', async () => {
  const f = setup(), team = { workspaceId: randomUUID(), expectedMemberId: randomUUID() };
  const permissions = { cards: [], digest: 'first', canPlan: true, canApply: false, columns: [] };
  f.remote.projectPlanning.mockResolvedValue(permissions);
  const read = { ...f.scope, team, action: 'prepareTasks', ideaIds: [] } as const;
  const prepare = (member = team) => f.service.handle({ ...read, ideaIds: [], team: member });
  const before = await prepare();
  const base = { ...f.scope, team, action: 'taskSection', ideaIds: [] as string[], selection: before.taskSelection! } as const;
  const saved = await f.service.handle({ ...base, operation: 'save', confirmed: true, id: randomUUID(),
    section: { text: 'Private content', plan, depth: 'balanced' } });
  expect((await prepare()).taskSections).toHaveLength(1);
  expect((await prepare({ ...team, expectedMemberId: randomUUID() })).taskSections).toEqual([]);
  expect((await prepare({ ...team, workspaceId: randomUUID() })).taskSections).toEqual([]);
  // Membership may change during asynchronous profile selection.
  f.remote.projectPlanning.mockResolvedValueOnce(permissions).mockResolvedValue({ ...permissions, canPlan: false });
  const denied = await f.service.handle({ ...base, operation: 'open', id: saved.taskSavedId! });
  expect(denied.taskSections).toBeUndefined();
  expect(denied.taskSection).toBeUndefined();
  expect(JSON.stringify(f.remote.projectPlanning.mock.calls)).not.toContain('Private content');
});

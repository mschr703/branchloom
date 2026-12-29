import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { deferSection, type TaskAncestor } from '../../src/shared/idea-task-ancestors';
import type { SectionContent, TaskNode, TaskPlan } from '../../src/shared/idea-task-plan';
import { taskSections } from '../../src/main/idea-task-sections';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { cardRunGate } from '../../src/main/parallel-runs';
import { removeFolder } from '../../src/main/remove-folder';
import { StarterPack } from '../../src/main/starter-pack';
import { StudioStore } from '../../src/main/store';

const task = (key: string, after: string[], later = true): TaskNode => ({
  key, after, later, title: 'Station ' + key, result: 'Show ' + key, test: 'Visit ' + key, role: 'code', priority: 'high',
});
const a = task('a', [], false), b = task('b', ['a']), c = task('c', ['a', 'b']);
const plan: TaskPlan = { concept: 'Trip', question: '', tasks: [a, b, c] };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-earlier-')), file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); removeFolder(root); });
  const projectId = store.createProject({ name: 'Trip', path: root }).id, scope = { projectId };
  const selection = taskSections(store, scope, []).taskSelection;
  const request = { selection, source: 'ideas', action: 'taskSection' } as const;
  function save(content: Pick<SectionContent, 'plan' | 'ancestors'>) {
    const saved = taskSections(store, scope, [], { ...request, ideaIds: [], operation: 'save', id: randomUUID(),
      confirmed: true, section: { ...content, depth: 'full', text: 'Trip' } });
    if (!('taskSavedId' in saved) || !saved.taskSavedId) throw Error();
    return saved.taskSavedId;
  }
  function open(id: string) {
    const state = taskSections(store, scope, [], { ...request, ideaIds: [], operation: 'open', id });
    if (!('taskSection' in state) || !state.taskSection) throw Error();
    return { ...state.taskSection, identity: state.taskIdentity };
  }
  async function send(version: TaskPlan, parent?: string) {
    const pack = new StarterPack({ store, remote: {} as never, boardChanged: () => undefined });
    const id = taskSections(store, scope, [], undefined, version).taskIdentity!.transferId;
    const digest = projectPlanningData(store, projectId, { action: 'read', source: 'ideas', whole: true }).digest;
    const result = await pack.submit({ projectId, columnId: store.snapshot(projectId).columns[0]!.id,
      ordered: true, action: 'create', plan: { id, sourceIds: [], digest, confirmed: true },
      cards: version.tasks.filter(t => !t.later).map(t => ({ key: t.key, title: t.title, description: t.result,
        after: t.after, priority: t.priority, criterion: t.test, ...(parent && { existing: [{ cardId: parent,
          revision: store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(parent) as number }] }) })) });
    expect(result.cards).toHaveLength(1);
    await pack.taskTransfer({ ...scope, action: 'acknowledge', planId: id });
    return result.cards[0]!.cardId!;
  }
  return { save, open, send, get store() { return store; },
    restart() { store.close(); store = new StudioStore(file); } };
}

it('keeps both direct predecessors through two restarts without sharing old board metadata', async () => {
  const f = fixture();
  const first = f.save({ plan }), firstCard = await f.send(plan);
  f.restart();
  const one = f.open(first);
  const rest = deferSection(one.plan, [a], one.identity);
  expect(rest.plan.tasks).toEqual([{ ...b, after: [] }, { ...c, after: ['b'] }]);
  expect(rest.ancestors.map(item => item.cardId)).toEqual([firstCard, firstCard]);
  const next = { ...rest.plan, tasks: rest.plan.tasks.map(item => ({ ...item, later: item.key !== 'b' })) };
  const second = f.save({ plan: next, ancestors: rest.ancestors.map(item => ({ ...item, revision: 12, currentTitle: 'Old name' })) });
  const nextCard = await f.send(next, firstCard);
  expect(cardRunGate(f.store, nextCard).dependencies.map(d => d.prerequisiteCardId)).toEqual([firstCard]);
  f.restart();
  const two = f.open(second);
  const last = deferSection(two.plan, [two.plan.tasks[0]!], two.identity, two.ancestors);
  expect(last.plan.tasks).toEqual([{ ...c, after: [] }]);
  const third = f.save(last);
  f.restart();
  const expected = [
    { child: 'c', key: 'a', title: a.title, transferId: one.identity!.transferId, cardId: firstCard },
    { child: 'c', key: 'b', title: b.title, transferId: two.identity!.transferId, cardId: nextCard },
  ];
  expect(f.open(third).ancestors).toEqual(expected);
  expect(f.store.db.prepare('SELECT data FROM idea_task_sections WHERE id=?').pluck().get(second)).not.toContain('Old name');
  f.store.db.prepare('DELETE FROM task_plan_proofs WHERE approval IN (SELECT approval FROM task_plan_bindings WHERE plan_id=?)')
    .run(one.identity!.transferId);
  f.restart();
  expect(f.open(third).ancestors).toEqual([{ ...expected[0], cardId: undefined }, expected[1]]);
});

it('does not reselect an absent, substituted or unproved predecessor by title or key', async () => {
  const f = fixture();
  const first = f.save({ plan });
  await f.send(plan);
  const rest = deferSection(plan, [a], f.open(first).identity);
  const parent = rest.ancestors[0]!;
  for (const edit of [{ cardId: undefined }, { cardId: randomUUID() }, { transferId: randomUUID() }, { key: 'other' }]) {
    const id = f.save({ plan: rest.plan, ancestors: [{ ...parent, ...edit }] });
    const saved = f.open(id).ancestors!;
    expect(saved).toHaveLength(1);
    expect(saved[0]).not.toHaveProperty('cardId');
  }
  expect(() => f.save({ plan: rest.plan, ancestors: [parent, parent] })).toThrow();
  expect(() => f.save({ plan: rest.plan, ancestors: [{ ...parent, child: 'gone' }] })).toThrow();
});

it('keeps unresolved edges on overlap, duplicate titles or an incomplete lookup', () => {
  const identity = { transferId: randomUUID(), bound: true, reserved: ['a'], applied: [{ key: 'a', cardId: randomUUID() }] };
  const unresolved = (items: TaskAncestor[]) => {
    expect(items.map(item => item.child)).toEqual(['b', 'c']);
    expect(items.every(item => !item.cardId)).toBe(true);
  };
  unresolved(deferSection(plan, [a]).ancestors);
  unresolved(deferSection(plan, [a], { ...identity, bound: false }).ancestors);
  unresolved(deferSection(plan, [a], { ...identity, applied: undefined }).ancestors);
  unresolved(deferSection({ ...plan, tasks: [a, { ...b, title: a.title }, c] }, [a], identity).ancestors);
  unresolved(deferSection({ ...plan, tasks: [a, { ...b, later: false }, c] }, [a], identity).ancestors);
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { listIdeas, previewIdeaCardConversion, previewIdeaSelection, previewIdeaSynthesis, saveIdea, saveIdeaSynthesis } from '../../src/main/ideas';
import { setProjectRunPause } from '../../src/main/project-pause';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { PLANNING_CHANGED, projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { acceptTrelloIdeas, previewTrelloIdeas } from '../../src/main/trello-ideas';
import { acceptWhiteboardNodeDraft, createWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import type { PlanningEdit } from '../../src/shared/project-planning';
import { TEAM_ORDER_CYCLE, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../../src/shared/team-run-order';

const edit = (id: string, after: string[] = []): PlanningEdit => ({ id, priority: 'high', after });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-idea-plan-'));
  const file = join(root, 'ideas.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Stations', path: root }).id;
  const columns = store.snapshot(projectId).columns;
  const todo = columns[0]!.id, done = columns.at(-1)!.id;
  const read = () => projectPlanningData(store, projectId, { action: 'read', source: 'ideas' });
  const apply = (digest: string, edits: PlanningEdit[], columnId = todo) => projectPlanningData(store, projectId,
    { action: 'apply', source: 'ideas', columnId, confirmed: true, digest, edits, reorder: true });
  const idea = (title: string) => saveIdea(store, { projectId, title, body: 'Private notes', turns: [], category: 'idea' });
  const place = (ideaId: string) => createWhiteboardNode(store, { projectId, title: 'Draft', shape: 'note', x: 0, y: 0,
    planState: 'draft', reference: { kind: 'idea', ideaId } });
  const restart = () => { store.close(); store = new StudioStore(file); return store; };
  return { store, projectId, todo, done, read, apply, idea, place, restart };
}

function importIdeas(store: StudioStore, projectId: string, count: number) {
  const trelloId = (id: number) => id.toString(16).padStart(24, '0');
  const lists = ['Rückgabe', 'Buchung', 'Werkstatt', 'Kasse'].map((name, i) => ({ id: trelloId(i + 2), name }));
  const cards = Array.from({ length: count }, (_, i) => ({
    id: trelloId(i + 100), idList: lists[i % lists.length]!.id, closed: false,
    name: i === 0 || i === count - 1 ? 'Doppelbuchung vermeiden' : 'Station ' + i + ' für den Piloten freischalten',
    desc: 'Private Hinweise zum Standort ' + i, labels: [{ name: 'Pilot' }],
  }));
  const json = JSON.stringify({ id: trelloId(1), name: 'Radverleih', lists, cards });
  const preview = previewTrelloIdeas(store, { projectId, json });
  expect(preview.eligible).toBe(count);
  const input = { projectId, json, fingerprint: preview.fingerprint, category: 'backlog' as const,
    sourceIds: preview.cards.map(c => c.sourceId) };
  const { created } = acceptTrelloIdeas(store, input);
  expect(created).toHaveLength(count);
  return { created, input };
}

it('transfers eight of 200 imported ideas manually only after confirmation, without running a model', async () => {
  const { store, projectId, todo, done, read, restart } = fixture();
  const { created, input } = importIdeas(store, projectId, 200);
  const run = vi.fn(async () => { throw Error('Unexpected agent'); });
  const service = new ProjectPlanningService(store, {} as never, undefined, run);
  onTestFinished(() => service.dispose());
  const items = created.slice(117, 125).reverse();
  const ideaIds = items.map(i => i.id);
  const request = { projectId, action: 'transfer', source: 'ideas', digest: read().digest,
    confirmed: true, ideaIds, columnId: todo } as const;
  await expect(service.handle({ ...request, confirmed: false as never })).rejects.toThrow();
  await expect(service.handle({ ...request, source: undefined as never })).rejects.toThrow();
  await expect(service.handle({ ...request, ideaIds: [] })).rejects.toThrow();
  await expect(service.handle({ ...request, ideaIds: [...ideaIds, ideaIds[0]!] })).rejects.toThrow();
  await expect(service.handle({ ...request, ideaIds: [...ideaIds, projectId] })).rejects.toThrow();
  await expect(service.handle({ ...request, columnId: done })).rejects.toThrow();
  store.db.prepare('UPDATE columns SET name=? WHERE id=?').run('Open', todo);
  await expect(service.handle(request)).rejects.toThrow();
  expect(store.snapshot(projectId).cards).toEqual([]);
  expect(service.busy).toBe(false);
  const current = { ...request, digest: read().digest };
  const pending = service.handle(current);
  expect(service.busy).toBe(true);
  await expect(service.handle(current)).rejects.toThrow();
  const result = await pending;
  expect(result).toMatchObject({ status: 'applied', created: 8, applied: 8, excluded: { completed: 8 } });
  expect(result.cards).toHaveLength(192);
  await expect(service.handle(current)).rejects.toThrow();
  expect(service.busy).toBe(false);
  expect(run).not.toHaveBeenCalled();
  service.dispose();
  const reopened = restart();
  const board = reopened.snapshot(projectId);
  expect(board.cards.map(c => c.title)).toEqual(items.map(i => i.title));
  expect(board.cards.map(c => c.description)).toEqual(items.map(i => i.body));
  expect(board.cards.every(c => c.columnId === todo && c.priority === 'none')).toBe(true);
  expect(board.sessions).toEqual([]);
  expect(read().cards).toHaveLength(192);
  expect(acceptTrelloIdeas(reopened, input).created).toHaveLength(0);
});

it('plans 400 Trello ideas before Kanban and persists the exact order, prerequisites, origins and draft references', () => {
  const { store, projectId, todo, read, apply, place, restart } = fixture();
  const { created, input } = importIdeas(store, projectId, 400);
  const first = created[0]!, last = created.at(-1)!;
  const node = place(first.id);
  const before = read();
  expect(before.cards).toHaveLength(400);
  expect(new Set(before.cards.map(c => c.id))).toEqual(new Set(created.map(i => i.id)));
  expect(before.cards.find(c => c.id === first.id)).toEqual({ id: first.id, title: first.title, columnId: 'ideas',
    column: 'Rückgabe', priority: 'none', after: [], size: Buffer.byteLength(first.body) });
  expect(JSON.stringify(before)).not.toContain('Private Hinweise');
  expect(read().digest).toBe(before.digest);
  expect(store.snapshot(projectId).cards).toEqual([]);

  const order = [...created].reverse();
  const edits = order.map(({ id }, index) => edit(id, index ? [order[index - 1]!.id] : []));
  edits[0]!.priority = 'urgent';
  const after = apply(before.digest, edits);
  expect(after).toMatchObject({ cards: [], created: 400, excluded: { completed: 400, locked: 0, archived: 0 } });
  expect(() => apply(before.digest, edits)).toThrow(PLANNING_CHANGED);
  const reopened = restart();
  expect(read().digest).toBe(after.digest);
  const snapshot = reopened.snapshot(projectId);
  expect(snapshot.sessions).toEqual([]);
  const links = new Map(listIdeas(reopened, projectId).map(i => [i.id, i.cardId]));
  expect(snapshot.cards.map(c => c.id)).toEqual(order.map(i => links.get(i.id)));
  expect(snapshot.cards.map(c => c.description)).toEqual(order.map(i => i.body));
  expect(snapshot.cards.every(c => c.columnId === todo)).toBe(true);
  expect(snapshot.cards.map(c => c.priority)).toEqual(edits.map(e => e.priority));
  const dependencies = projectPlanningData(reopened, projectId, { action: 'read' }).cards;
  expect(dependencies.map(c => c.after)).toEqual(edits.map(e => e.after.map(id => links.get(id))));
  expect(links.get(first.id)).not.toEqual(links.get(last.id));
  expect(whiteboardSnapshot(reopened, projectId).nodes[0]).toMatchObject({ id: node.id, planState: 'draft',
    sourceIdeaId: first.id, reference: { kind: 'card', cardId: links.get(first.id) } });
  expect(previewIdeaCardConversion(reopened, { projectId, ideaId: first.id, columnId: todo }))
    .toMatchObject({ mode: 'link', cardId: links.get(first.id) });
  const repeated = reopened.previewTrelloImport(input);
  expect(repeated.cards.map(c => c.importedCardId)).toEqual(created.map(i => links.get(i.id)));
  expect(acceptTrelloIdeas(reopened, input).created).toHaveLength(0);
  expect(reopened.acceptTrelloImport({ ...input, columnId: todo }).created).toHaveLength(0);
}, 30_000);

it('converts the full 5000-idea import limit in one selection without starting an agent', () => {
  const { store, projectId, read, apply } = fixture();
  const { created } = importIdeas(store, projectId, 5000);
  const before = read();
  expect(before.cards).toHaveLength(5000);
  const after = apply(before.digest, created.map(i => edit(i.id)));
  expect(after.created).toBe(5000);
  expect(after.cards).toEqual([]);
  expect(store.db.prepare('SELECT COUNT(DISTINCT card_id) FROM trello_imports WHERE project_id=?').pluck().get(projectId)).toBe(5000);
  expect(store.db.prepare('SELECT COUNT(*) FROM sessions').pluck().get()).toBe(0);
}, 90_000);

it('skips processed, merged and multi-source notes, leaving unselected ideas intact', () => {
  const { store, projectId, read, apply, idea, place } = fixture();
  const a = idea('First'), b = idea('Second'), merged = idea('Merged'), accepted = idea('Whiteboard');
  const node = place(accepted.id);
  acceptWhiteboardNodeDraft(store, { projectId, nodeId: node.id, expectedUpdatedAt: node.updatedAt });
  store.db.prepare('INSERT INTO idea_match_links VALUES (?, ?, ?, ?, ?)')
    .run(projectId, a.id, 'idea', merged.id, new Date().toISOString());
  const selection = { projectId, ideaIds: [a.id, b.id] };
  const input = { ...selection, selectionPreviewToken: previewIdeaSelection(store, selection).previewToken,
    title: 'Combined proposal', body: 'Review both sources first', category: 'idea' as const };
  const joint = saveIdeaSynthesis(store, { ...input, previewToken: previewIdeaSynthesis(store, input).previewToken });
  const before = read();
  expect(new Set(before.cards.map(c => c.id))).toEqual(new Set([a.id, b.id]));
  expect(before.excluded).toEqual({ archived: 0, completed: 1, locked: 2 });
  for (const id of [accepted.id, merged.id, joint.id]) expect(() => apply(before.digest, [edit(id)])).toThrow(TEAM_ORDER_INVALID);
  expect(apply(before.digest, [edit(a.id)])).toMatchObject({ created: 1, cards: [{ id: b.id, column: 'Ideenraum' }] });
  expect(listIdeas(store, projectId).filter(i => i.cardId).map(i => i.id)).toEqual([a.id]);
});

it('rejects stale notes, placements, changed targets, automatic starts, completion columns and paused projects', () => {
  const { store, projectId, todo, done, read, apply, idea, place } = fixture();
  const auto = store.createColumn({ projectId, name: 'Agent', autoStart: true, agentId: store.agents()[0]!.id });
  const a = idea('First'), b = idea('Second');
  const edits = [edit(a.id), edit(b.id, [a.id])];
  const before = read();
  for (const id of [done, auto.id]) {
    expect(before.ideaColumns?.some(c => c.id === id)).toBe(false);
    expect(() => apply(before.digest, edits, id)).toThrow(TEAM_ORDER_INVALID);
  }
  saveIdea(store, { ...a, body: 'Changed description' });
  expect(() => apply(before.digest, edits)).toThrow(PLANNING_CHANGED);
  const prior = read();
  place(a.id);
  expect(() => apply(prior.digest, edits)).toThrow(PLANNING_CHANGED);
  const target = read();
  store.updateColumn({ id: todo, name: 'New intake' });
  expect(() => apply(target.digest, edits)).toThrow(PLANNING_CHANGED);
  const valid = read();
  expect(() => apply(valid.digest, [edit(a.id, [b.id])])).toThrow(TEAM_ORDER_INVALID);
  expect(() => apply(valid.digest, [edit(a.id, [b.id]), edit(b.id, [a.id])])).toThrow(TEAM_ORDER_CYCLE);
  setProjectRunPause(store, { projectId, paused: true });
  expect(read().canPlan).toBe(false);
  expect(() => apply(valid.digest, edits)).toThrow(TEAM_ORDER_LOCKED);
  setProjectRunPause(store, { projectId, paused: false });
  store.db.prepare("INSERT INTO project_queues (project_id,state,updated_at) VALUES (?,'running',?)").run(projectId, 'now');
  expect(read().canApply).toBe(false);
  expect(() => apply(valid.digest, edits)).toThrow(TEAM_ORDER_LOCKED);
  expect(store.snapshot(projectId).cards).toEqual([]);
});

it('rolls back cards, Whiteboard and Trello bindings if a dependency cannot be saved', () => {
  const { store, projectId, read, apply, place } = fixture();
  const { created, input } = importIdeas(store, projectId, 4);
  const [a, b] = [created[0]!, created[1]!];
  place(a.id);
  const before = read();
  store.db.exec("CREATE TRIGGER reject_edge BEFORE INSERT ON card_run_dependencies BEGIN SELECT RAISE(ABORT, 'edge failed'); END");
  expect(() => apply(before.digest, [edit(a.id), edit(b.id, [a.id])])).toThrow('edge failed');
  expect(read()).toEqual(before);
  expect(store.snapshot(projectId).cards).toEqual([]);
  expect(whiteboardSnapshot(store, projectId).nodes[0]?.reference).toEqual({ kind: 'idea', ideaId: a.id });
  expect(store.previewTrelloImport(input).cards.every(c => c.importedCardId === null)).toBe(true);
});

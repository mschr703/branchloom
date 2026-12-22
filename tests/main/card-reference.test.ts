import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { describe, expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { localCardReferences } from '../../src/main/card-reference';
import { localCardTrash } from '../../src/main/card-trash';
import { cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { snapshotTeamPlan } from '../../src/main/team-plan-snapshot';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { trashRequest } from '../../src/shared/card-trash';
import type { Card } from '../../src/shared/types';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-reference-'));
  const file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => {
    if (store.db.open) store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const projectId = store.createProject({ name: 'Sample', path: root }).id;
  const columns = store.snapshot(projectId).columns;
  const agent = store.saveAgent({ name: 'Fake', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
  const add = (title: string, column = columns[0]!) =>
    store.createCard({ projectId, columnId: column.id, title, description: title + ' in full' });
  const f = {
    get store() { return store; }, projectId, columns, agent, add,
    preview: (...cards: Card[]) => localCardReferences(store, { projectId, action: 'preview', cardIds: cards.map(card => card.id) }).preview!,
    convert: (...cards: Card[]) => localCardReferences(store, { projectId, action: 'convert', confirmed: true,
      cards: f.preview(...cards).map(({ id, stamp }) => ({ id, stamp })) }),
    restore: (...cards: Card[]) => localCardReferences(store, { projectId, action: 'restore', confirmed: true,
      cards: f.list().filter(item => cards.some(card => card.id === item.id)).map(({ id, stamp }) => ({ id, stamp })) }),
    list: () => localCardReferences(store, { projectId, action: 'list' }).items,
    flow: (...cards: Card[]) => store.createWorkflow({ projectId, name: 'Build', cardIds: cards.map(card => card.id),
      steps: [{ id: randomUUID(), columnId: columns[2]!.id, agentId: agent.id, requireApproval: true }] }),
    restart() { store.close(); store = new StudioStore(file); return store; },
  };
  return f;
}

describe('turning an existing card into a reference', () => {
  it('keeps the same card with its content, place and links, also after a restart and an undo', () => {
    const f = fixture();
    const setup = f.add('Set up scenes');
    const coin = f.add('A coin is the smallest currency');
    const later = f.add('Build the shop');
    setCardRunDependencies(f.store, { cardId: coin.id, prerequisiteCardIds: [setup.id] });
    setCardRunDependencies(f.store, { cardId: later.id, prerequisiteCardIds: [coin.id] });
    const before = f.store.card(coin.id);
    const links = f.store.db.prepare('SELECT * FROM card_run_dependencies ORDER BY child_card_id').all();
    expect(f.store.snapshot(f.projectId).references).toBeUndefined();

    expect(f.convert(coin).items).toMatchObject([{ id: coin.id, title: coin.title, columnName: 'To Do' }]);
    const reopened = f.restart();
    expect(f.list()).toMatchObject([{ id: coin.id }]);
    expect(reopened.snapshot(f.projectId).references).toEqual([coin.id]);
    expect(reopened.card(coin.id)).toEqual(before);
    expect(reopened.db.prepare('SELECT * FROM card_run_dependencies ORDER BY child_card_id').all()).toEqual(links);

    expect(f.restore(coin).items).toEqual([]);
    expect(reopened.card(coin.id)).toEqual(before);
    expect(reopened.snapshot(f.projectId).references).toBeUndefined();
  });

  it('cannot be started by hand, resumed, planned into a route or claimed by an older app', () => {
    const f = fixture();
    const coin = f.add('Currency');
    const task = f.add('Shop');
    const cancelled = f.flow(coin);
    f.store.db.prepare("UPDATE workflows SET state='cancelled' WHERE id=?").run(cancelled.id);
    const draft = f.flow(task);
    f.convert(coin);

    const gate = cardRunGate(f.store, coin.id);
    expect(gate.canStart).toBe(false);
    expect(gate.blockers).toEqual([expect.stringContaining('Referenz')]);
    const start = { cardId: coin.id, agentId: f.agent.id };
    expect(() => reserveCardSession(f.store, start)).toThrow('Referenz');
    expect(() => f.store.createSession(start)).toThrow('Referenz');
    expect(() => f.flow(coin)).toThrow('Referenz');
    expect(() => f.flow(task, coin)).toThrow('Referenz');
    expect(() => f.store.updateDraftWorkflow({ ...draft, cardIds: [task.id, coin.id] })).toThrow('Referenz');
    const plan = saveWorkflowPlan(f.store, { projectId: f.projectId, previous: null, plan: { name: 'Release', tasks: [
      { id: 'one', after: [], title: 'One', description: 'Sample', steps: [{ columnId: f.columns[4]!.id, role: null, requireApproval: false, instruction: 'Check' }] },
    ] } });
    expect(() => applyWorkflowPlan(f.store, { ...plan, requestId: 'run',
      bindings: [{ taskId: 'one', card: { id: coin.id, updatedAt: coin.updatedAt } }] })).toThrow('Referenz');
    expect(() => f.store.db.prepare(`INSERT INTO sessions(id,project_id,card_id,agent_id,state,started_at)
      VALUES('old',?,?,?,'running','2026-01-01')`).run(f.projectId, coin.id, f.agent.id)).toThrow('Referenz');
    expect(() => f.store.db.prepare('INSERT INTO queue_runs(project_id,card_id,workflow_id) VALUES(?,?,?)')
      .run(f.projectId, coin.id, draft.id)).toThrow('Referenz');
    expect(f.store.snapshot(f.projectId).sessions).toEqual([]);
    expect(f.store.snapshot(f.projectId).workflows).toHaveLength(2);

    // The remaining work is unaffected, and an undo makes the same card startable again.
    f.store.setWorkflowState(draft.id, 'running');
    f.restore(coin);
    expect(cardRunGate(f.store, coin.id).canStart).toBe(true);
    expect(reserveCardSession(f.store, start).cardId).toBe(coin.id);
  });

  it('is skipped by the queue instead of blocking the next task', () => {
    const f = fixture();
    const coin = f.add('Currency');
    const task = f.add('Shop');
    expect(f.store.nextQueueCard(f.projectId)?.id).toBe(coin.id);
    f.convert(coin);
    expect(f.store.queueCandidates(f.projectId).map(card => card.id)).toEqual([task.id]);
    expect(f.store.nextQueueCard(f.projectId)?.id).toBe(task.id);
    f.store.setQueueContinueBlocked({ projectId: f.projectId, enabled: true });
    expect(f.store.nextQueueCard(f.projectId)?.id).toBe(task.id);
  });

  it('protects running, planned, finished, reviewed and archived work', () => {
    const f = fixture();
    const [free, running, planned, dated, done, checked, waiting, archived] =
      ['Free', 'Running', 'Planned', 'Dated', 'Done', 'Checked', 'Waiting', 'Archived'].map(title => f.add(title)) as Card[];
    reserveCardSession(f.store, { cardId: running!.id, agentId: f.agent.id });
    f.flow(planned!);
    f.store.db.prepare("UPDATE cards SET completed_at='2026-01-01T00:00:00.000Z' WHERE id=?").run(dated!.id);
    f.store.moveCard({ id: done!.id, columnId: f.columns[5]!.id });
    f.store.db.prepare(`INSERT INTO card_qa_reports(id,card_id,project_id,requested_url,started_at,ended_at,status,diagnostics_json)
      VALUES('qa',?,?,'http://127.0.0.1:5181','2026-01-01','2026-01-01','passed','[]')`).run(checked!.id, f.projectId);
    f.store.db.prepare(`INSERT INTO board_reviews(id,project_id,card_id,role,required,instruction,approved)
      VALUES('review',?,?,'qa',1,'Check','yes')`).run(f.projectId, waiting!.id);
    f.store.setCardArchived({ id: archived!.id, archived: true });
    const all = [free!, running!, planned!, dated!, done!, checked!, waiting!, archived!];
    expect(Object.fromEntries(f.preview(...all).map(card => [card.title, card.protection]))).toEqual({ Free: null, Running: 'running',
      Planned: 'planned', Dated: 'done', Done: 'done', Checked: 'reviewed', Waiting: 'reviewed', Archived: 'archived' });
    for (const card of all.slice(1)) expect(() => f.convert(free!, card)).toThrow('geschützt');
    expect(f.list()).toEqual([]);
    expect(f.convert(free!).items).toHaveLength(1);
  });

  it('names cards that wait for the reference and keeps them closed until someone decides', () => {
    const f = fixture();
    const coin = f.add('Currency');
    const shop = f.add('Shop');
    setCardRunDependencies(f.store, { cardId: shop.id, prerequisiteCardIds: [coin.id] });
    expect(f.preview(coin, shop)).toMatchObject([{ id: coin.id, waiting: [{ id: shop.id, title: 'Shop' }] }, { id: shop.id, waiting: [] }]);
    f.convert(coin);
    expect(cardRunGate(f.store, shop.id)).toMatchObject({ canStart: false,
      blockers: ['Vorgänger „Currency“ ist eine Referenz und liefert kein Ergebnis. Entferne die Abhängigkeit oder mach daraus wieder eine Aufgabe.'] });
    setCardRunDependencies(f.store, { cardId: shop.id, prerequisiteCardIds: [] });
    expect(cardRunGate(f.store, shop.id).canStart).toBe(true);
  });

  it('writes nothing for a stale, unconfirmed, repeated or foreign selection', () => {
    const f = fixture();
    const [coin, map] = [f.add('Currency'), f.add('Map')];
    const cards = f.preview(coin, map).map(({ id, stamp }) => ({ id, stamp }));
    const request = { projectId: f.projectId, action: 'convert' as const, confirmed: true as const, cards };
    expect(() => localCardReferences(f.store, { ...request, confirmed: false } as never)).toThrow('geändert');
    expect(() => localCardReferences(f.store, { ...request, cards: [] })).toThrow('geändert');
    expect(() => localCardReferences(f.store, { ...request, cards: [cards[0]!, cards[0]!] })).toThrow('geändert');
    expect(() => localCardReferences(f.store, { ...request, cards: [cards[0]!, { id: randomUUID(), stamp: cards[0]!.stamp }] })).toThrow('geändert');
    const other = f.store.createProject({ name: 'Other', path: tmpdir() }).id;
    expect(() => localCardReferences(f.store, { ...request, projectId: other })).toThrow('geändert');
    f.store.updateCard({ id: map.id, title: 'Map of the first area' });
    expect(() => localCardReferences(f.store, request)).toThrow('geändert');
    expect(f.list()).toEqual([]);

    f.convert(coin);
    expect(() => f.convert(coin)).toThrow('geändert');
    const [first] = f.list();
    f.restore(coin);
    f.convert(coin);
    expect(() => localCardReferences(f.store, { projectId: f.projectId, action: 'restore', confirmed: true,
      cards: [{ id: coin.id, stamp: first!.stamp }] })).toThrow('geändert');
    expect(f.list()).toHaveLength(1);
  });

  it('does not hand a task back to a queue that is running', () => {
    const f = fixture();
    const coin = f.add('Currency');
    f.convert(coin);
    f.store.db.prepare("INSERT INTO project_queues(project_id,state,updated_at) VALUES(?,'running','2026-01-01')").run(f.projectId);
    expect(() => f.restore(coin)).toThrow('Warteschlange');
    f.store.db.prepare("UPDATE project_queues SET state='paused' WHERE project_id=?").run(f.projectId);
    expect(f.restore(coin).items).toEqual([]);
  });

  it('keeps the lock when the project is opened to a team on this device, but not in a plan for another server', () => {
    const f = fixture();
    const coin = f.add('Currency');
    f.convert(coin);
    expect(() => snapshotTeamPlan(f.store, f.projectId)).toThrow('PLAN_REFERENCES');
    createTeamWorkspace(f.store.db, { workspaceName: 'Local', projectId: f.projectId, ownerName: 'Owner' });
    expect(f.store.snapshot(f.projectId).references).toEqual([coin.id]);
    expect(cardRunGate(f.store, coin.id).canStart).toBe(false);
    expect(() => f.list()).toThrow('Teamansicht');
    expect(() => f.preview(coin)).toThrow('Teamansicht');
  });

  it('is left out of planning and can go to the trash and back without losing the lock', () => {
    const f = fixture();
    const [coin, shop] = [f.add('Currency'), f.add('Shop')];
    f.convert(coin);
    expect(projectPlanningData(f.store, f.projectId, { action: 'read' })).toMatchObject({
      cards: [{ id: shop.id }], excluded: { archived: 0, completed: 0, locked: 0, references: 1 } });
    expect(f.store.previewCardDeletion(coin.id).canDelete).toBe(true);
    const [item] = localCardTrash(f.store, trashRequest(f.store.card(coin.id))).items;
    expect(f.list()).toEqual([]);
    expect(f.store.snapshot(f.projectId).references).toBeUndefined();
    localCardTrash(f.store, { action: 'restore', confirmed: true, projectId: f.projectId, cardId: coin.id, stamp: item!.stamp });
    expect(f.list()).toMatchObject([{ id: coin.id }]);
    expect(cardRunGate(f.store, coin.id).canStart).toBe(false);
  });

  it('adds the lock to an older database and leaves no marker behind when the project goes', () => {
    const f = fixture();
    const coin = f.add('Currency');
    for (const name of f.store.db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'reference_%'").pluck().all())
      f.store.db.exec(`DROP TRIGGER ${name}`);
    f.store.db.exec('DROP TABLE card_references');
    const upgraded = f.restart();
    expect(f.list()).toEqual([]);
    f.convert(coin);
    expect(() => upgraded.createSession({ cardId: coin.id, agentId: f.agent.id })).toThrow('Referenz');
    upgraded.db.prepare('DELETE FROM projects WHERE id=?').run(f.projectId);
    expect(upgraded.db.prepare('SELECT count(*) FROM card_references').pluck().get()).toBe(0);
  });

  it('changes 60 of 300 cards at once and leaves the other 240 as they were', () => {
    const f = fixture();
    const cards = Array.from({ length: 300 }, (_, i) => f.add('Card ' + String(i + 1).padStart(3, '0')));
    const chosen = cards.filter((_, i) => i % 5 === 0);
    const before = f.store.snapshot(f.projectId).cards;
    expect(f.convert(...chosen).items).toHaveLength(60);
    const after = f.restart().snapshot(f.projectId);
    expect(after.cards).toEqual(before);
    expect(new Set(after.references)).toEqual(new Set(chosen.map(card => card.id)));
    expect(f.store.nextQueueCard(f.projectId)?.id).toBe(cards[1]!.id);
    expect(f.restore(...chosen).items).toEqual([]);
  });
});

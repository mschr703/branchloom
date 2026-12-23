import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { localCardTrash, localTrashCount, localTrashEffects } from '../../src/main/card-trash';
import { searchProjectMemoryIndex, syncTasks } from '../../src/main/project-memory-index';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { snapshotTeamPlan } from '../../src/main/team-plan-snapshot';
import { trashRequest } from '../../src/shared/card-trash';
import { saveIdea } from '../../src/main/ideas';
import { linkIdeaMatch, previewIdeaMatches } from '../../src/main/idea-matches';
import { localCardReferences } from '../../src/main/card-reference';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { hideWhiteboardCards } from '../../src/main/whiteboard-hidden-cards';
import { CardPages } from '../../src/main/card-page';
import { TeamCardPages } from '../../src/main/team-card-page';
import { teamCardKey } from '../../src/shared/browser-space';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-trash-'));
  const file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => {
    if (store.db.open) store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const projectId = store.createProject({ name: 'Sample', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const card = store.createCard({ projectId, columnId, title: 'Sandcastle', description: 'Unused draft' });
  const list = () => localCardTrash(store, { projectId, action: 'list' }).items;
  const restore = (stamp: string) => localCardTrash(store, { action: 'restore', confirmed: true, projectId, cardId: card.id, stamp });
  const purge = (stamp: string, cardId = card.id) =>
    localCardTrash(store, { action: 'purge', confirmed: true, permanent: true, projectId, cardId, stamp });
  const effects = (cardId = card.id) => localTrashEffects(store, { projectId, cardId });
  const share = () => createTeamWorkspace(store.db, { workspaceName: 'Local', projectId, ownerName: 'Owner' });
  return { store, card, projectId, columnId, list, restore, purge, effects, share, restart() { store.close(); store = new StudioStore(file); return store; } };
}

it.each([false, true])('preserves the original card, column and archive state after restart (archived: %s)', archived => {
  const f = fixture();
  const card = archived ? f.store.setCardArchived({ id: f.card.id, archived: true }) : f.card;
  const { items } = localCardTrash(f.store, trashRequest(card));
  expect(items).toMatchObject([{ id: card.id, title: card.title, archived }]);
  const reopened = f.restart();
  expect(f.list()).toEqual(items);
  expect(reopened.snapshot(card.projectId).cards).toEqual([]);
  expect(reopened.snapshot(card.projectId).trash).toEqual({ count: 1, columnIds: [card.columnId] });
  expect(() => reopened.deleteColumn(card.columnId)).toThrow('Papierkorb');
  expect(reopened.exportProjectPackage(card.projectId).cards).toEqual([]);
  expect(snapshotTeamPlan(reopened, card.projectId).plan.cards).toEqual([]);
  // Runs and references may still point at the card, so it reads as archived and accepts no change.
  expect(reopened.card(card.id).archivedAt).not.toBeNull();
  expect(() => reopened.updateCard({ id: card.id, title: 'Changed' })).toThrow('wiederherstellen');
  expect(() => localCardTrash(reopened, trashRequest(reopened.card(card.id)))).toThrow();
  expect(() => reopened.setCardArchived({ id: card.id, archived: false })).toThrow('Papierkorb');
  expect(() => reopened.db.prepare('UPDATE cards SET archived_at=NULL WHERE id=?').run(card.id)).toThrow('Papierkorb');
  expect(() => reopened.db.prepare('DELETE FROM cards WHERE id=?').run(card.id)).toThrow('Papierkorb');
  expect(() => f.share()).toThrow('Papierkorb');
  expect(localTrashCount(reopened.db, card.projectId)).toBe(1);
  const first = items[0]!.stamp;
  expect(f.restore(first).items).toEqual([]);
  expect(reopened.card(card.id)).toEqual({ ...card, updatedAt: expect.any(String) });
  expect(reopened.snapshot(card.projectId).trash).toBeUndefined();
  localCardTrash(reopened, trashRequest(reopened.card(card.id)));
  expect(() => f.restore(first)).toThrow('geändert');
  f.restore(f.list()[0]!.stamp);
  f.share();
  expect(() => f.list()).toThrow('lokale Projekte');
  expect(() => localCardTrash(reopened, trashRequest(reopened.card(card.id)))).toThrow('lokale Projekte');
  expect(reopened.snapshot(card.projectId).cards).toHaveLength(1);
});

it('keeps archived cards intact when opening an older database without the trash schema', () => {
  const f = fixture();
  const archived = f.store.setCardArchived({ id: f.card.id, archived: true });
  f.store.db.exec(`DROP TRIGGER trash_protect_delete; DROP TRIGGER trash_protect_restore;
    DROP TRIGGER trash_before_team_share; DROP TRIGGER trash_skip_old_index; DROP TABLE local_card_trash;`);
  const upgraded = f.restart();
  expect(f.list()).toEqual([]);
  expect(upgraded.card(archived.id)).toEqual(archived);
  expect(localCardTrash(upgraded, trashRequest(archived)).items[0]?.archived).toBe(true);
});

it('keeps trash out of planning counts and duplicate suggestions and protects existing idea links', () => {
  const { store, card, projectId, restore, purge, effects } = fixture();
  const idea = saveIdea(store, { projectId, title: card.title, body: '', category: 'idea', turns: [] });
  const matches = () => previewIdeaMatches(store, { projectId, ideaId: idea.id }).candidates;
  expect(matches()).toMatchObject([{ id: card.id }]);
  const item = localCardTrash(store, trashRequest(card)).items[0]!;
  expect(matches()).toEqual([]);
  expect(projectPlanningData(store, projectId, { action: 'read' })).toMatchObject({ cards: [], excluded: { archived: 0 } });
  restore(item.stamp);
  linkIdeaMatch(store, { projectId, ideaId: idea.id, kind: 'card', sourceId: card.id, expectedSignature: matches()[0]!.signature });
  expect(effects()).toMatchObject({ other: true });
  const linked = localCardTrash(store, trashRequest(store.card(card.id))).items[0]!;
  expect(() => purge(linked.stamp)).toThrow('verknüpfte Arbeit');
});

it('removes search and FTS content, including after an old reindex, then restores it', () => {
  const { store, card, projectId, restore } = fixture();
  const search = () => searchProjectMemoryIndex(store, { projectId, query: card.title, kind: 'task' }).hits;
  syncTasks(store, projectId);
  expect(search()).toMatchObject([{ cardId: card.id }]);
  const item = localCardTrash(store, trashRequest(card)).items[0]!;
  expect(search()).toEqual([]);
  syncTasks(store, projectId);
  store.db.prepare(`INSERT INTO project_memory_sources(project_id,kind,source_id,title,body,updated_at,fingerprint)
    VALUES(?, 'task', ?, ?, '', ?, 'older-client')`).run(projectId, card.id, card.title, card.updatedAt);
  expect(search()).toEqual([]);
  restore(item.stamp);
  expect(search()).toMatchObject([{ cardId: card.id }]);
});

it('rejects a stale card and an unconfirmed action', () => {
  const { store, card, list } = fixture();
  const input = trashRequest(card);
  expect(() => localCardTrash(store, { ...input, confirmed: false } as never)).toThrow();
  store.updateCard({ id: card.id, title: 'New title' });
  expect(() => localCardTrash(store, input)).toThrow('geändert');
  expect(list()).toEqual([]);
  expect(store.card(card.id).archivedAt).toBeNull();
});

it('names what hangs on a card, keeps it through the trash and only removes an unlinked card for good', () => {
  const { store, card, projectId, columnId, list, restore, purge, effects } = fixture();
  expect(effects()).toEqual({ projectId, cardId: card.id, locked: false, discussions: 0, drafts: 0, dependencies: 0, proofs: 0,
    other: false, trello: 'none' });
  const next = store.createCard({ projectId, columnId, title: 'Moat' });
  const session = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id });
  expect(effects()).toMatchObject({ locked: true, proofs: 1 });
  expect(() => localCardTrash(store, trashRequest(store.card(card.id)))).toThrow('Agentensitzung');
  store.finishSession(session.id, 'exited', 0);
  store.db.prepare('INSERT INTO card_run_dependencies(child_card_id,prerequisite_card_id,created_at) VALUES(?,?,?)')
    .run(next.id, card.id, card.createdAt);
  store.db.prepare(`INSERT INTO project_chat_threads(id,project_id,title,turns_json,turn_count,created_at,updated_at)
    VALUES('thread',?,'Example',?,2,?,?)`).run(projectId, JSON.stringify([{ role: 'user' },
      { role: 'assistant', sources: [{ kind: 'task', sourceId: card.id }] }]), card.createdAt, card.updatedAt);
  expect(effects()).toMatchObject({ locked: false, dependencies: 1, proofs: 1, other: true });
  const item = localCardTrash(store, trashRequest(store.card(card.id))).items[0]!;
  expect(() => purge(item.stamp)).toThrow('verknüpfte Arbeit');
  expect(list()).toEqual([item]);
  expect(store.snapshot(projectId).sessions).toHaveLength(1);
  restore(item.stamp);
  expect(store.snapshot(projectId).cards).toHaveLength(2);
  expect(effects()).toMatchObject({ dependencies: 1, proofs: 1, other: true });
});

it('removes an unlinked card with its criteria for good, only from the trash and only from the reviewed state', () => {
  const f = fixture();
  const { store, card, projectId, list, restore, purge } = f;
  store.db.prepare('INSERT INTO card_acceptance_criteria(id,card_id,text,position,created_at,updated_at) VALUES(?,?,?,1,?,?)')
    .run('criterion', card.id, 'Tall enough', card.createdAt, card.createdAt);
  expect(() => purge('')).toThrow('geändert');
  const { stamp } = localCardTrash(store, trashRequest(store.card(card.id))).items[0]!;
  expect(() => localCardTrash(store, { action: 'purge', confirmed: true, projectId, cardId: card.id, stamp } as never)).toThrow('geändert');
  restore(stamp);
  const again = localCardTrash(store, trashRequest(store.card(card.id))).items[0]!;
  expect(() => purge(stamp)).toThrow('geändert');
  expect(purge(again.stamp).items).toEqual([]);
  const reopened = f.restart();
  expect(list()).toEqual([]);
  expect(reopened.snapshot(projectId).trash).toBeUndefined();
  expect(reopened.db.prepare('SELECT count(*) FROM cards').pluck().get()).toBe(0);
  expect(reopened.db.pragma('foreign_key_check')).toEqual([]);
  f.share();
});

it('does not take the last page next to a card for linked work', () => {
  const { store, card, projectId, purge, effects } = fixture();
  const ports = { cardOn: () => null };
  new CardPages(store, { card: () => null }, ports, () => null).visited(card.id, 'https://example.com/plan');
  new TeamCardPages(store.db, ports, () => null, async () => null)
    .visited(teamCardKey({ workspaceId: 'team', projectId, memberId: 'owner' }, card.id), 'https://example.com/plan');
  for (const table of ['card_pages', 'team_card_pages'])
    expect(store.db.prepare(`SELECT count(*) FROM ${table} WHERE card_id=?`).pluck().get(card.id), table).toBe(1);
  expect(effects()).toMatchObject({ other: false });
  const { stamp } = localCardTrash(store, trashRequest(store.card(card.id))).items[0]!;
  expect(purge(stamp).items).toEqual([]);
});

it('does not take a card that is hidden beside the whiteboard for linked work', () => {
  const { store, card, projectId, purge, effects } = fixture();
  hideWhiteboardCards(store, { projectId, cardIds: [card.id], hidden: true });
  expect(effects()).toMatchObject({ other: false });
  const { stamp } = localCardTrash(store, trashRequest(store.card(card.id))).items[0]!;
  expect(purge(stamp).items).toEqual([]);
  expect(store.db.prepare('SELECT count(*) FROM whiteboard_hidden_cards').pluck().get()).toBe(0);
});

it('keeps the marker of a reference card in the trash and forgets it with the card', () => {
  const { store, card, projectId, restore, purge } = fixture();
  const [preview] = localCardReferences(store, { action: 'preview', projectId, cardIds: [card.id] }).preview!;
  localCardReferences(store, { action: 'convert', projectId, confirmed: true, cards: [{ id: card.id, stamp: preview!.stamp }] });
  const { stamp } = localCardTrash(store, trashRequest(store.card(card.id))).items[0]!;
  restore(stamp);
  expect(store.snapshot(projectId).references).toEqual([card.id]);
  purge(localCardTrash(store, trashRequest(store.card(card.id))).items[0]!.stamp);
  expect(store.db.prepare('SELECT count(*) FROM card_references').pluck().get()).toBe(0);
});

it('leaves linked trash out of a project export and refuses a team plan that would lose the links', () => {
  const { store, card, projectId, columnId, restore } = fixture();
  const first = store.createCard({ projectId, columnId, title: 'Moat' });
  const last = store.createCard({ projectId, columnId, title: 'Flag' });
  const steps = [{ id: 'step', columnId, agentId: null, requireApproval: false }];
  store.createWorkflow({ projectId, name: 'Both', cardIds: [card.id, last.id], steps });
  store.createWorkflow({ projectId, name: 'Only', cardIds: [card.id], steps });
  const link = store.db.prepare('INSERT INTO card_run_dependencies(child_card_id,prerequisite_card_id,created_at) VALUES(?,?,?)');
  link.run(card.id, first.id, card.createdAt);
  link.run(last.id, card.id, card.createdAt);
  store.db.prepare('INSERT INTO card_acceptance_criteria(id,card_id,text,position,created_at,updated_at) VALUES(?,?,?,1,?,?)')
    .run('00000000-0000-4000-8000-000000000001', card.id, 'Tall enough', card.createdAt, card.createdAt);
  const complete = store.exportProjectPackage(projectId);
  expect(complete.workflows.map(item => item.name).sort()).toEqual(['Both', 'Only']);
  expect(complete.links).toHaveLength(2);
  const { stamp } = localCardTrash(store, trashRequest(store.card(card.id))).items[0]!;
  const reduced = store.exportProjectPackage(projectId);
  expect(reduced.cards.map(item => item.title)).toEqual(['Moat', 'Flag']);
  expect(reduced).toMatchObject({ workflows: [{ name: 'Both', cardIds: [last.id] }], links: [] });
  expect(() => snapshotTeamPlan(store, projectId)).toThrow('PLAN_TRASH');
  restore(stamp);
  expect(store.exportProjectPackage(projectId)).toEqual(complete);
  expect(snapshotTeamPlan(store, projectId).plan.dependencies).toHaveLength(2);
});

it('moves an imported card, creates it again on the next import once it is gone and rejects a running queue or another project', () => {
  const { store, card, projectId, list, purge, effects } = fixture();
  const input = trashRequest(card);
  expect(() => localCardTrash(store, { ...input, projectId: 'other' })).toThrow();
  store.db.prepare("INSERT INTO project_queues(project_id,state,updated_at) VALUES(?,'running',?)").run(projectId, card.updatedAt);
  expect(() => localCardTrash(store, input)).toThrow('pausieren');
  expect(effects()).toMatchObject({ locked: true });
  store.db.prepare("UPDATE project_queues SET state='off' WHERE project_id=?").run(projectId);
  store.db.prepare("INSERT INTO trello_imports(project_id,source_id,card_id,imported_at) VALUES(?,'synthetic',?,?)")
    .run(projectId, card.id, card.updatedAt);
  expect(effects()).toMatchObject({ locked: false, trello: 'again', other: false });
  localCardTrash(store, input);
  expect(store.db.prepare('SELECT count(*) FROM trello_imports').pluck().get()).toBe(1);
  purge(list()[0]!.stamp);
  expect(store.db.prepare('SELECT count(*) FROM trello_imports').pluck().get()).toBe(0);
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { localCardTrash, localTrashCount } from '../../src/main/card-trash';
import { searchProjectMemoryIndex, syncTasks } from '../../src/main/project-memory-index';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { snapshotTeamPlan } from '../../src/main/team-plan-snapshot';
import { trashRequest } from '../../src/shared/card-trash';
import { saveIdea } from '../../src/main/ideas';
import { linkIdeaMatch, previewIdeaMatches } from '../../src/main/idea-matches';
import { projectPlanningData } from '../../src/main/project-planning-store';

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
  const share = () => createTeamWorkspace(store.db, { workspaceName: 'Local', projectId, ownerName: 'Owner' });
  return { store, card, projectId, list, restore, share, restart() { store.close(); store = new StudioStore(file); return store; } };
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
  const { store, card, projectId, restore } = fixture();
  const idea = saveIdea(store, { projectId, title: card.title, body: '', category: 'idea', turns: [] });
  const matches = () => previewIdeaMatches(store, { projectId, ideaId: idea.id }).candidates;
  expect(matches()).toMatchObject([{ id: card.id }]);
  const item = localCardTrash(store, trashRequest(card)).items[0]!;
  expect(matches()).toEqual([]);
  expect(projectPlanningData(store, projectId, { action: 'read' })).toMatchObject({ cards: [], excluded: { archived: 0 } });
  restore(item.stamp);
  linkIdeaMatch(store, { projectId, ideaId: idea.id, kind: 'card', sourceId: card.id, expectedSignature: matches()[0]!.signature });
  expect(store.previewCardDeletion(card.id).canDelete).toBe(false);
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

it('rejects a stale card, an unconfirmed action, and a reference created after preview', () => {
  const { store, card, projectId, list } = fixture();
  const input = trashRequest(card);
  expect(() => localCardTrash(store, { ...input, confirmed: false } as never)).toThrow();
  const current = store.updateCard({ id: card.id, title: 'New title' });
  expect(() => localCardTrash(store, input)).toThrow('geändert');
  expect(store.previewCardDeletion(card.id).canDelete).toBe(true);
  store.db.prepare(`INSERT INTO project_chat_threads(id,project_id,title,turns_json,turn_count,created_at,updated_at)
    VALUES('thread',?,'Example',?,2,?,?)`).run(projectId, JSON.stringify([{ role: 'user' },
      { role: 'assistant', sources: [{ kind: 'task', sourceId: card.id }] }]), card.createdAt, card.updatedAt);
  expect(() => localCardTrash(store, trashRequest(current))).toThrow('Projektchat');
  expect(list()).toEqual([]);
  expect(store.card(card.id).archivedAt).toBeNull();
});

it('leaves Trello imports linked and rejects a new queue claim or a different project', () => {
  const { store, card, projectId, list } = fixture();
  const input = trashRequest(card);
  expect(() => localCardTrash(store, { ...input, projectId: 'other' })).toThrow();
  store.db.prepare("INSERT INTO project_queues(project_id,state,updated_at) VALUES(?,'running',?)").run(projectId, card.updatedAt);
  expect(() => localCardTrash(store, input)).toThrow('pausieren');
  store.db.prepare("UPDATE project_queues SET state='off' WHERE project_id=?").run(projectId);
  store.db.prepare("INSERT INTO trello_imports(project_id,source_id,card_id,imported_at) VALUES(?,'synthetic',?,?)")
    .run(projectId, card.id, card.updatedAt);
  expect(() => localCardTrash(store, input)).toThrow('verknüpfte Daten');
  expect(list()).toEqual([]);
  expect(store.card(card.id)).toEqual(card);
});

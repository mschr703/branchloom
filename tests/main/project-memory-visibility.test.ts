import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import Database from 'better-sqlite3';
import { localCardTrash } from '../../src/main/card-trash';
import { projectMemoryIndexStatus, readProjectMemorySource, searchProjectMemoryIndex, syncTasks } from '../../src/main/project-memory-index';
import { StudioStore } from '../../src/main/store';
import { trashRequest } from '../../src/shared/card-trash';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'memory-visibility-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const projectId = store.createProject({ name: 'Orchard', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const add = (title: string) => store.createCard({ projectId, columnId, title, description: 'Rain gauge settings' });
  const record = (cardId: string) => {
    const run = store.createSession({ cardId, agentId: store.agents()[0]!.id });
    store.appendOutput(run.id, 'Rain gauge inspected');
    store.finishSession(run.id, 'exited', 0);
    return run.id;
  };
  const lookup = (query: string) => searchProjectMemoryIndex(store, { projectId, query }).hits;
  const preview = () => searchProjectMemoryIndex(store, { projectId, query: '', kind: 'task', activeTasksOnly: true }).hits;
  const task = (sourceId: string) => readProjectMemorySource(store, { projectId, kind: 'task', sourceId });
  const counts = () => projectMemoryIndexStatus(store, projectId).counts;
  return { root, store, projectId, add, record, lookup, preview, task, counts };
}

it('ranks a moved task by its live date before limiting the first page', () => {
  const { store, projectId, add, lookup } = fixture();
  const first = add('Inspect irrigation');
  for (let i = 0; i < 24; i++) add('Plot ' + i);
  store.db.prepare('UPDATE cards SET updated_at=? WHERE project_id=?').run('2025-01-03T00:00:00Z', projectId);
  store.db.prepare('UPDATE cards SET updated_at=? WHERE id=?').run('2025-01-02T00:00:00Z', first.id);
  syncTasks(store, projectId);
  expect(lookup('').map(hit => hit.sourceId)).not.toContain(first.id);
  const moved = store.moveCard({ id: first.id, columnId: store.snapshot(projectId).columns[1]!.id });
  expect(lookup('')[0]).toMatchObject({ sourceId: first.id, updatedAt: moved.updatedAt });
});

it.each(['move', 'archive'])('reports the current task timestamp between %s and index refresh', action => {
  const { store, projectId, add, lookup, preview, task } = fixture();
  const card = add('Inspect irrigation');
  const earlier = '2025-01-02T00:00:00.000Z';
  store.db.prepare('UPDATE cards SET updated_at=? WHERE id=?').run(earlier, card.id);
  syncTasks(store, projectId);
  expect(preview()).toMatchObject([{ sourceId: card.id, updatedAt: earlier }]);

  const current = action === 'move'
    ? store.moveCard({ id: card.id, columnId: store.snapshot(projectId).columns[1]!.id })
    : store.setCardArchived({ id: card.id, archived: true });
  expect(current.updatedAt).not.toBe(earlier);
  const source = { kind: 'task', sourceId: card.id, updatedAt: current.updatedAt };
  for (const query of ['gauge', '']) {
    expect(lookup(query)).toMatchObject([action === 'archive' ? { ...source, archived: true } : source]);
  }
  expect(task(card.id)).toMatchObject(source);
  expect(preview()).toEqual([]);

  syncTasks(store, projectId);
  if (action === 'move') expect(preview()).toMatchObject([source]);
  else expect(preview()).toEqual([]);
});

it('hides a trashed card and its saved run from recent results, word matches and counts until restoration', () => {
  const { store, projectId, add, record, lookup, preview, task, counts } = fixture();
  const card = add('Inspect garden');
  const run = record(card.id);
  syncTasks(store, projectId);
  const both = [card.id, run].sort();
  for (const query of ['', 'gauge']) expect(lookup(query).map(hit => hit.sourceId).sort()).toEqual(both);
  expect(preview().map(hit => hit.sourceId)).toEqual([card.id]);
  const item = localCardTrash(store, trashRequest(store.card(card.id))).items[0]!;
  for (const query of ['', 'gauge']) expect(lookup(query)).toEqual([]);
  expect(preview()).toEqual([]);
  expect(task(card.id)).toBeNull();
  expect(counts()).toMatchObject({ task: 0, conversation: 0 });
  localCardTrash(store, { action: 'restore', projectId, cardId: card.id, confirmed: true, stamp: item.stamp });
  expect(counts()).toMatchObject({ task: 1, conversation: 1 });
  for (const query of ['', 'gauge']) expect(lookup(query).map(hit => hit.sourceId).sort()).toEqual(both);
  store.setCardArchived({ id: card.id, archived: true });
  expect(lookup('gauge').map(hit => hit.archived)).toEqual([true, true]);
});

it('checks project membership and trash markers even when the index still has rows from an older app', () => {
  const { store, projectId, root, add, record, lookup, task, counts } = fixture();
  const missing = add('Removed'), moved = add('Moved'), hidden = add('Discarded'), keep = add('Current');
  record(moved.id);
  syncTasks(store, projectId);
  const path = join(root, 'second');
  mkdirSync(path);
  const next = store.createProject({ name: 'Pond', path });
  store.db.prepare('UPDATE cards SET project_id=?, column_id=? WHERE id=?')
    .run(next.id, store.snapshot(next.id).columns[0]!.id, moved.id);
  store.db.prepare('DELETE FROM cards WHERE id=?').run(missing.id);
  store.db.prepare('INSERT INTO local_card_trash(card_id, deleted_at, stamp, indexed) VALUES(?, ?, ?, 1)')
    .run(hidden.id, hidden.createdAt, 'test');
  for (const query of ['', 'gauge']) expect(lookup(query).map(hit => hit.sourceId)).toEqual([keep.id]);
  expect(counts()).toMatchObject({ task: 1, conversation: 0 });
  for (const card of [missing, moved, hidden]) expect(task(card.id)).toBeNull();
  expect(task(keep.id)?.body).toContain('Rain gauge settings');
});

it('drops an outdated excerpt before the next refresh even if two edits share a timestamp', () => {
  const { store, projectId, add, lookup, task, counts } = fixture();
  const card = add('Watering');
  syncTasks(store, projectId);
  store.db.prepare('UPDATE cards SET description=? WHERE id=?').run('Changed note', card.id);
  expect(lookup('gauge')).toEqual([]);
  expect(lookup('')).toEqual([]);
  expect(task(card.id)).toBeNull();
  expect(counts().task).toBe(0);
  syncTasks(store, projectId);
  expect(lookup('changed').map(hit => hit.sourceId)).toEqual([card.id]);
});

it('isolates counts across transactions, projects and changes from a second connection', () => {
  const { root, store, projectId, add, counts } = fixture();
  const card = add('Valve settings');
  syncTasks(store, projectId);
  const initial = counts();
  expect(initial.task).toBe(1);
  initial.task = 12;
  expect(counts().task).toBe(1);
  expect(() => store.db.transaction(() => {
    store.db.prepare('UPDATE cards SET title=? WHERE id=?').run('Changed', card.id);
    expect(counts().task).toBe(0);
    throw Error('Rollback');
  })()).toThrow('Rollback');
  expect(counts().task).toBe(1);

  const other = join(root, 'second');
  mkdirSync(other);
  const next = store.createProject({ name: 'Fountain', path: other });
  expect(counts().task).toBe(1);
  expect(projectMemoryIndexStatus(store, next.id).counts.task).toBe(0);
  expect(counts().task).toBe(1);
  const connection = new Database(join(root, 'test.sqlite'));
  try {
    connection.prepare('UPDATE cards SET description=? WHERE id=?').run('New text', card.id);
    expect(counts().task).toBe(0);
    connection.prepare('UPDATE cards SET description=? WHERE id=?').run('Rain gauge settings', card.id);
    expect(counts().task).toBe(1);
  } finally { connection.close(); }
});

it('applies the limit after checking card text and offers only current versions for comparison', () => {
  const { store, projectId, add, lookup, counts } = fixture();
  const valid = add('Garden 1');
  for (let i = 0; i < 24; i++) add('Plot ' + i);
  store.db.prepare('UPDATE cards SET updated_at=? WHERE id=?').run('2025-01-02T00:00:00Z', valid.id);
  syncTasks(store, projectId);
  store.db.prepare('UPDATE cards SET description=? WHERE id<>?').run('Replacement', valid.id);
  for (const query of ['', 'gauge']) expect(lookup(query).map(hit => hit.sourceId)).toEqual([valid.id]);
  expect(counts().task).toBe(1);
  const eligible = () => searchProjectMemoryIndex(store, { projectId, query: '', kind: 'task', activeTasksOnly: true }).hits;
  expect(eligible().map(hit => hit.sourceId)).toEqual([valid.id]);
  store.db.prepare('UPDATE cards SET updated_at=? WHERE id=?').run('2025-02-02T00:00:00Z', valid.id);
  expect(eligible()).toEqual([]);
  expect(lookup('gauge').map(hit => hit.sourceId)).toEqual([valid.id]);
});

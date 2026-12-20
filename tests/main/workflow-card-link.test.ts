import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { cardRunGate, setCardRunDependencies } from '../../src/main/parallel-runs';
import { StudioStore } from '../../src/main/store';
import { directWorkflowLinks, linkWorkflowCards } from '../../src/main/workflow-card-link';
import type { Card } from '../../src/shared/types';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_CYCLE, TEAM_ORDER_INVALID, TEAM_ORDER_LOCKED } from '../../src/shared/team-run-order';

const version = ({ id, updatedAt }: Card) => ({ id, updatedAt });
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-link-'));
  const file = join(root, 'studio.sqlite');
  const db = new StudioStore(file);
  onTestFinished(() => {
    if (db.db.open) db.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 3 });
  });
  const projectId = db.createProject({ name: 'Stock', path: root }).id;
  const columnId = db.snapshot(projectId).columns[0]!.id;
  const make = (title: string) => db.createCard({ projectId, columnId, title });
  const first = make('Stock'), next = make('Stock'), other = make('Price');
  const request = { first: version(first), next: version(next), projectId, confirmed: true as const };
  return { db, file, first, next, other, request, projectId };
}

it('adds a single prerequisite and leaves earlier links, card content, columns and agents untouched across a restart', () => {
  const f = setup();
  setCardRunDependencies(f.db, { cardId: f.next.id, prerequisiteCardIds: [f.other.id] });
  const old = f.db.card(f.next.id);
  const gate = linkWorkflowCards(f.db, { ...f.request, next: version(old) });
  expect(gate.canStart).toBe(false);
  expect(gate.dependencies.map(item => item.prerequisiteCardId).sort()).toEqual([f.first.id, f.other.id].sort());
  expect(f.db.card(f.next.id)).toEqual({ ...old, updatedAt: expect.any(String) });
  expect(f.db.card(f.first.id)).toEqual(f.first);
  expect(f.db.snapshot(f.projectId)).toMatchObject({ sessions: [], workflows: [], cards: expect.any(Array) });
  expect(f.db.snapshot(f.projectId).cards).toHaveLength(3);
  f.db.close();
  const after = new StudioStore(f.file);
  try {
    expect(cardRunGate(after, f.next.id).dependencies).toEqual(gate.dependencies);
    const reverse = { ...f.request, first: version(after.card(f.next.id)), next: version(after.card(f.first.id)) };
    expect(() => linkWorkflowCards(after, reverse)).toThrow(TEAM_ORDER_CYCLE);
    expect(() => linkWorkflowCards(after, { ...f.request, next: reverse.first })).toThrow(/already exists/);
    expect(cardRunGate(after, f.first.id).dependencies).toEqual([]);
  } finally { after.close(); }
});

it('rejects a stale, unconfirmed, cross-project or self link before changing the board', () => {
  const f = setup();
  const apply = (changes: object) => () => linkWorkflowCards(f.db, { ...f.request, ...changes });
  expect(apply({ confirmed: false })).toThrow(TEAM_ORDER_INVALID);
  expect(apply({ first: null })).toThrow(TEAM_ORDER_INVALID);
  expect(apply({ first: version(f.next) })).toThrow(TEAM_ORDER_INVALID);
  expect(apply({ projectId: 'other' })).toThrow(TEAM_ORDER_CHANGED);
  expect(apply({ next: { ...version(f.next), updatedAt: '2020-01-01T10:00:00Z' } })).toThrow(TEAM_ORDER_CHANGED);
  expect(apply({ first: { ...version(f.first), updatedAt: '2020-01-01T10:00:00Z' } })).toThrow(TEAM_ORDER_CHANGED);
  f.db.db.prepare('UPDATE cards SET completed_at = updated_at WHERE id=?').run(f.first.id);
  expect(apply({})).toThrow(TEAM_ORDER_CHANGED);
  expect(cardRunGate(f.db, f.next.id).dependencies).toEqual([]);
});

it.each(['first', 'next'] as const)('leaves both cards unchanged if a run starts on %s after the preview', side => {
  const f = setup();
  const agent = f.db.saveAgent({ name: 'Example', kind: 'custom', command: process.execPath, args: [], enabled: true, model: null });
  f.db.createSession({ cardId: f[side].id, agentId: agent.id });
  expect(() => linkWorkflowCards(f.db, f.request)).toThrow(TEAM_ORDER_LOCKED);
  expect(cardRunGate(f.db, f.next.id).dependencies).toEqual([]);
});

it('keeps an explicit order visible on return, invalidates a stale confirmation and never removes a different link', () => {
  const { db, projectId, first, next, other, request } = setup();
  linkWorkflowCards(db, request);
  const links = directWorkflowLinks(db, projectId);
  expect(links).toEqual([{ firstId: first.id, nextId: next.id, revision: expect.any(Number) }]);
  expect(directWorkflowLinks(db, 'other')).toEqual([]);
  const remove = { ...request, next: version(db.card(next.id)), remove: { revision: links[0]!.revision } };
  setCardRunDependencies(db, { cardId: next.id, prerequisiteCardIds: [first.id, other.id] });
  expect(() => linkWorkflowCards(db, remove)).toThrow(TEAM_ORDER_CHANGED);
  expect(directWorkflowLinks(db, projectId)).toHaveLength(2);
  const fresh = directWorkflowLinks(db, projectId).find(row => row.firstId === first.id)!;
  const result = linkWorkflowCards(db, { ...remove, next: version(db.card(next.id)), remove: { revision: fresh.revision } });
  expect(result.dependencies).toMatchObject([{ prerequisiteCardId: other.id }]);
  expect(directWorkflowLinks(db, projectId)).toEqual([{ firstId: other.id, nextId: next.id, revision: fresh.revision + 1 }]);
  expect(db.snapshot(projectId).cards).toHaveLength(3);
  expect(db.snapshot(projectId).sessions).toHaveLength(0);
});

it('does not present an inherited predecessor as removable, even with a redundant legacy manual edge', () => {
  const { db, projectId, first, next, request } = setup();
  linkWorkflowCards(db, request);
  const [{ revision }] = directWorkflowLinks(db, projectId);
  db.db.prepare(`INSERT INTO card_splits (id, parent_card_id, child_card_id, depends_on_card_id, position, created_at)
    VALUES ('split', ?, ?, ?, 1, ?)`).run(first.id, next.id, first.id, new Date().toISOString());
  expect(directWorkflowLinks(db, projectId)).toEqual([]);
  expect(() => linkWorkflowCards(db, { ...request, next: version(db.card(next.id)), remove: { revision } }))
    .toThrow(TEAM_ORDER_CHANGED);
  expect(cardRunGate(db, next.id).dependencies).toMatchObject([{ prerequisiteCardId: first.id, source: 'split' }]);
});
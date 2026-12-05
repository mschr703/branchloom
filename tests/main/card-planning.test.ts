import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-planning-'));
  roots.push(root);
  const path = join(root, 'studio.sqlite');
  const store = new StudioStore(path);
  const project = store.createProject({ name: 'Synthetic', path: root });
  const column = store.snapshot(project.id).columns[0]!;
  const card = store.createCard({ projectId: project.id, columnId: column.id, title: 'Plan an invitation', labels: ['Team'] });
  return { root, path, store, project, card };
}

describe('saved card planning', () => {
  it('keeps area and manual next step distinct from labels and survives a restart', () => {
    const { path, store, project, card } = fixture();
    expect(card).toMatchObject({ planningArea: null, nextStep: null, labels: ['Team'] });
    const saved = store.updateCard({ id: card.id, planningArea: '  Access  ', nextStep: '  Agree on roles  ' });
    expect(saved).toMatchObject({ planningArea: 'Access', nextStep: 'Agree on roles', labels: ['Team'] });
    store.updateCard({ id: card.id, labels: ['Security'] });
    store.close();
    const reopened = new StudioStore(path);
    expect(reopened.snapshot(project.id).cards[0]).toMatchObject({ planningArea: 'Access', nextStep: 'Agree on roles', labels: ['Security'] });
    expect(reopened.updateCard({ id: card.id, planningArea: null, nextStep: null })).toMatchObject({ planningArea: null, nextStep: null });
    reopened.close();
  });

  it('rejects invalid planning text without modifying the saved values', () => {
    const { store, card } = fixture();
    store.updateCard({ id: card.id, planningArea: 'Team', nextStep: 'Check the review' });
    expect(() => store.updateCard({ id: card.id, planningArea: 'x'.repeat(81) })).toThrow('Planning area');
    expect(() => store.updateCard({ id: card.id, nextStep: 'one\ntwo' })).toThrow('Next step');
    expect(() => store.updateCard({ id: card.id, nextStep: 2 as never })).toThrow('Next step');
    expect(store.card(card.id)).toMatchObject({ planningArea: 'Team', nextStep: 'Check the review' });
    store.close();
  });

  it('preserves the area previously displayed from a legacy first label', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-legacy-planning-'));
    roots.push(root);
    const path = join(root, 'legacy.sqlite');
    const legacy = new Database(path);
    legacy.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
      CREATE TABLE columns (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL, auto_start INTEGER NOT NULL DEFAULT 0, agent_id TEXT);
      CREATE TABLE cards (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, column_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL, position INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, archived_at TEXT, labels_json TEXT NOT NULL DEFAULT '[]');
    `);
    const stamp = '2026-01-01T00:00:00.000Z';
    legacy.prepare('INSERT INTO projects VALUES (?, ?, ?, ?)').run('p', 'Legacy', root, stamp);
    legacy.prepare('INSERT INTO columns VALUES (?, ?, ?, ?, ?, ?)').run('todo', 'p', 'To Do', 0, 0, null);
    legacy.prepare('INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('old', 'p', 'todo', 'Keep the task', '', 0, stamp, stamp, null, '["Team","Urgent"]');
    legacy.close();
    const store = new StudioStore(path);
    expect(store.card('old')).toMatchObject({ planningArea: 'Team', nextStep: null });
    store.updateCard({ id: 'old', labels: ['Changed'] });
    expect(store.card('old').planningArea).toBe('Team');
    store.close();
  });
});

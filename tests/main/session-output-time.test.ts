import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-output-time-'));
  roots.push(root);
  const dbPath = join(root, 'studio.sqlite');
  const store = new StudioStore(dbPath);
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Synthetic card' });
  const agent = store.saveAgent({ name: 'Synthetic agent', kind: 'custom', command: 'synthetic', args: [], model: null, enabled: true });
  return { dbPath, store, project, card, agent };
}

it('records the last saved output time, keeps it after finish, and survives restart', () => {
  const { dbPath, store, project, card, agent } = fixture();
  const run = store.createSession({ cardId: card.id, agentId: agent.id });
  expect(run.lastOutputAt).toBeNull();
  store.appendOutput(run.id, '');
  expect(store.session(run.id).lastOutputAt).toBeNull();
  const before = Date.now();
  store.appendOutput(run.id, 'Read synthetic file\n');
  const saved = store.session(run.id);
  expect(saved.lastOutputAt).toBeTruthy();
  expect(Date.parse(saved.lastOutputAt!)).toBeGreaterThanOrEqual(before);
  expect(Date.parse(saved.lastOutputAt!)).toBeLessThanOrEqual(Date.now());
  expect(store.snapshot(project.id).sessions.find((session) => session.id === run.id)?.lastOutputAt).toBe(saved.lastOutputAt);
  store.finishSession(run.id, 'exited', 0);
  store.close();
  const reopened = new StudioStore(dbPath);
  try { expect(reopened.session(run.id).lastOutputAt).toBe(saved.lastOutputAt); }
  finally { reopened.close(); }
});

it('migrates older sessions without inventing timestamps for existing output', () => {
  const { dbPath, store, card, agent } = fixture();
  const run = store.createSession({ cardId: card.id, agentId: agent.id });
  store.appendOutput(run.id, 'Historical synthetic output\n');
  store.finishSession(run.id, 'exited', 0);
  store.db.exec('ALTER TABLE sessions DROP COLUMN last_output_at');
  store.close();
  const reopened = new StudioStore(dbPath);
  try {
    expect(reopened.session(run.id).output).toContain('Historical synthetic output');
    expect(reopened.session(run.id).lastOutputAt).toBeNull();
    const newRun = reopened.createSession({ cardId: card.id, agentId: agent.id });
    reopened.appendOutput(newRun.id, 'New synthetic output\n');
    expect(reopened.session(newRun.id).lastOutputAt).toBeTruthy();
  } finally { reopened.close(); }
});

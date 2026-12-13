import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildAgentArgs } from '../../src/main/cli';
import { projectCodexWorkflowAccess } from '../../src/main/project-agent-rights';
import { StudioStore } from '../../src/main/store';
import { AGENT_ROLES } from '../../src/shared/types';

const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

function open(path = ':memory:') {
  const store = new StudioStore(path);
  stores.push(store);
  return store;
}

describe('optional agent profile role', () => {
  it('keeps existing profiles, survives restart and preserves roles across older saves until explicitly cleared', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-profile-role-'));
    roots.push(root);
    const path = join(root, 'studio.sqlite');
    const legacy = new Database(path);
    try {
      legacy.exec(`CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, command TEXT NOT NULL, args_json TEXT NOT NULL, model TEXT, enabled INTEGER NOT NULL);
        INSERT INTO agents VALUES ('fixture', 'Reviewer', 'custom', 'fixture-cli', '["--check"]', 'test-model', 0)`);
    } finally { legacy.close(); }
    const store = open(path);
    const profile = { id: 'fixture', name: 'Reviewer', kind: 'custom' as const, command: 'fixture-cli', args: ['--check'], model: 'test-model', enabled: false };
    expect(store.agents()).toEqual([{ ...profile, role: null }]);
    expect(store.saveAgent({ ...profile, role: 'review' })).toEqual({ ...profile, role: 'review' });
    store.close();

    const reopened = open(path);
    expect(reopened.agent(profile.id)).toEqual({ ...profile, role: 'review' });
    reopened.db.prepare('INSERT INTO agents VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name')
      .run(profile.id, 'Older desktop', profile.kind, profile.command, '[]', null, 0);
    expect(reopened.agents()).toEqual([{ ...profile, name: 'Older desktop', role: 'review' }]);
    expect(reopened.saveAgent({ ...profile, name: 'Older renderer' })).toMatchObject({ name: 'Older renderer', role: 'review' });
    expect(reopened.saveAgent({ ...profile, role: null })).toEqual({ ...profile, role: null });
    reopened.close();
    expect(open(path).agent(profile.id)).toEqual({ ...profile, role: null });
  });

  it('keeps roles descriptive for every preset, including during a running session', () => {
    const store = open();
    expect(store.agents().map((item) => item.role)).toEqual([null, null, null, null]);
    const codex = store.agents().find((item) => item.kind === 'codex')!;
    const root = mkdtempSync(join(tmpdir(), 'branchloom-profile-role-'));
    roots.push(root);
    const project = store.createProject({ name: 'Fixture', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Fixture' });
    const run = store.createSession({ cardId: card.id, agentId: codex.id });
    store.recordAgentCapability(run.id, 'start');
    const evidence = store.agentCapabilityEvidence();
    const args = buildAgentArgs(codex, 'Fixture', 'one-shot');
    for (const role of AGENT_ROLES) {
      const saved = store.saveAgent({ ...codex, role });
      expect(saved).toEqual({ ...codex, role });
      expect(store.snapshot(project.id).agents).toContainEqual(saved);
      expect(buildAgentArgs(saved, 'Fixture', 'one-shot')).toEqual(args);
      expect(projectCodexWorkflowAccess(store, project.id).mode).toBe('workspace');
      expect(store.agentCapabilityEvidence()).toEqual(evidence);
    }
    expect(() => store.saveAgent({ ...codex, role: 'management', command: 'changed' })).toThrow('Laufendes Agentenprofil');
  });

  it('rejects unknown and malformed roles without partially updating the profile', () => {
    const store = open();
    const profile = store.saveAgent({ name: 'Fixture', kind: 'custom', command: 'fixture-cli', args: [], model: null, enabled: true, role: 'design' });
    for (const role of ['admin', '', ' coding ', false, 1, ['coding'], { role: 'design' }]) {
      expect(() => store.saveAgent({ ...profile, name: 'Changed', role: role as never })).toThrow('Invalid agent role');
    }
    expect(store.agent(profile.id)).toEqual(profile);
  });
});

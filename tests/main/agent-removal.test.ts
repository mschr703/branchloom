import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { removeAgent, restoreAgent } from '../../src/main/agent-removal';
import { StudioStore } from '../../src/main/store';
import { keptAgents } from '../../src/shared/agent-removal';

const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-agent-removal-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const open = () => { const store = new StudioStore(file); stores.push(store); return store; };
  const store = open();
  const project = store.createProject({ name: 'Musterprojekt', path: root });
  const columns = store.snapshot(project.id).columns;
  const agent = store.saveAgent({ name: 'Probe', kind: 'codex', command: 'codex', args: [], model: null, enabled: true, role: 'coding' });
  return { store, open, project, columns, agent };
}

it('says where a profile is still used and changes nothing', () => {
  const { store, project, columns, agent } = fixture();
  const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Startseite' });
  store.updateColumn({ id: columns[1]!.id, agentId: agent.id });
  const flow = store.createWorkflow({ projectId: project.id, name: 'Ablauf', cardIds: [card.id],
    steps: [{ id: 's', columnId: columns[2]!.id, agentId: agent.id, requireApproval: false }] });
  const session = store.createSession({ cardId: card.id, agentId: agent.id });
  expect(removeAgent(store, agent.id)).toEqual({ removed: false, uses: [
    { kind: 'run', project: 'Musterprojekt', name: 'Startseite' },
    { kind: 'column', project: 'Musterprojekt', name: columns[1]!.name },
    { kind: 'workflow', project: 'Musterprojekt', name: 'Ablauf' },
  ] });
  expect(store.agent(agent.id)).toEqual(agent);
  // Finished work names its agent but no longer holds it.
  store.finishSession(session.id, 'exited', 0);
  store.updateColumn({ id: columns[1]!.id, agentId: null });
  store.db.prepare("UPDATE workflows SET state = 'done' WHERE id = ?").run(flow.id);
  expect(removeAgent(store, agent.id)).toEqual({ removed: true, uses: [] });
});

it('keeps the name for finished runs, starts nothing new and survives a restart', () => {
  const { store, open, project, columns, agent } = fixture();
  const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Startseite' });
  store.finishSession(store.createSession({ cardId: card.id, agentId: agent.id }).id, 'exited', 0);
  removeAgent(store, agent.id);
  store.close();
  const next = open();
  const kept = next.snapshot(project.id);
  expect(kept.agents.find(item => item.id === agent.id)).toMatchObject({ name: 'Probe', enabled: false, removed: true });
  expect(kept.sessions[0]?.agentId).toBe(agent.id);
  expect(keptAgents(next.agents()).map(item => item.id)).not.toContain(agent.id);
  expect(() => next.saveAgent({ ...agent, enabled: true })).toThrow('gelöscht');
  expect(next.agent(agent.id).enabled).toBe(false);
});

it('brings a profile back as it was, also when it was switched off', () => {
  const { store, agent } = fixture();
  for (const enabled of [true, false]) {
    const saved = store.saveAgent({ ...agent, enabled });
    expect(removeAgent(store, agent.id).removed).toBe(true);
    expect(removeAgent(store, agent.id)).toEqual({ removed: true, uses: [] });
    expect(restoreAgent(store, agent.id)).toEqual(saved);
    expect(restoreAgent(store, agent.id)).toEqual(saved);
  }
  expect(() => removeAgent(store, 'missing')).toThrow();
});

it('does not create the standard profiles again after all of them were removed', () => {
  const { store, open } = fixture();
  for (const agent of store.agents()) removeAgent(store, agent.id);
  store.close();
  expect(keptAgents(open().agents())).toEqual([]);
});

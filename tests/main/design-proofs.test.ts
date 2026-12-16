import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { decideDesignGuide } from '../../src/main/design-guide';
import { DesignProofCollector, designProofs, removeLocalProof } from '../../src/main/design-proofs';
import { AgentBrowserBridge } from '../../src/main/agent-browser-bridge';
import { setAgentBrowserPolicy } from '../../src/main/agent-browser-policy';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-proof-test-')); roots.push(root);
  const db = join(root, 'studio.sqlite');
  const store = new StudioStore(db);
  const project = store.createProject({ name: 'Synthetic market', path: root });
  const key = { projectId: project.id, workspaceId: null };
  const agent = store.saveAgent({ name: 'Fixture', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Market' });
  const start = () => store.createSession({ cardId: card.id, agentId: agent.id });
  const enable = () => {
    decideDesignGuide(store, { ...key, action: 'save', expectedRevision: 0, draft: { text: '', requestScreenshot: true } });
    decideDesignGuide(store, { ...key, action: 'approve', expectedRevision: 1 });
  };
  const normalize = vi.fn((bytes: Buffer) => bytes);
  return { store, db, project, card, key, enable, start, normalize, proofs: new DesignProofCollector(store, normalize) };
}

it('only collects the open per-run file on successful exit and preserves the exact card across restart', () => {
  const { store, db, project, card, start, enable, proofs, normalize } = fixture();
  const first = start();
  expect(proofs.open(first)).toBe('');
  store.finishSession(first.id, 'exited', 0);
  enable();
  const session = start(), path = proofs.open(session);
  writeFileSync(path, png);
  store.finishSession(session.id, 'exited', 0);
  proofs.finish(session.id, true);
  expect(existsSync(path)).toBe(false);
  expect(normalize).toHaveBeenCalledWith(png);
  store.close();
  const restarted = new StudioStore(db);
  try {
    expect(designProofs(restarted, project.id)).toEqual([expect.objectContaining({ sessionId: session.id,
      cardId: card.id, source: 'agent', revision: 2, image: 'data:image/png;base64,' + png.toString('base64') })]);
    expect(designProofs(restarted, project.id, { workspaceId: 'w', memberId: 'm' })).toEqual([]);
  } finally { restarted.close(); }
});

it('treats missing or invalid images as absent and discards stopped or revoked runs', () => {
  const { store, project, key, start, enable, proofs, normalize } = fixture();
  try {
    enable();
    for (const mode of ['empty', 'invalid', 'oversize', 'stop', 'revoke']) {
      const session = start(), path = proofs.open(session);
      if (mode !== 'empty') writeFileSync(path, mode === 'invalid' ? 'not a png' : mode === 'oversize' ? Buffer.alloc(4_300_000) : png);
      if (mode === 'revoke') decideDesignGuide(store, { ...key, action: 'revoke', expectedRevision: 2 });
      store.finishSession(session.id, mode === 'stop' ? 'stopped' : 'exited', 0);
      proofs.finish(session.id, mode !== 'stop');
      expect(existsSync(path)).toBe(false);
    }
    expect(normalize).not.toHaveBeenCalled();
    const missing = designProofs(store, project.id);
    expect(missing).toHaveLength(1);
    expect(store.db.prepare("SELECT count(*) AS n FROM design_card_proofs WHERE source='missing'").get()).toEqual({ n: 3 });
    expect(missing.every(row => row.source === 'missing' && row.image === null)).toBe(true);
  } finally { store.close(); }
});

it('rotates only within the project, workspace and account and reports a full device without evicting other images', () => {
  const { store, proofs, normalize } = fixture();
  const team = { workspaceId: 'w', memberId: 'm' };
  const add = (id: string, projectId = 'p', actor = team, collector = proofs) => {
    const path = collector.create({ id, cardId: id, projectId, cardTitle: id, revision: 1, team: actor });
    writeFileSync(path, png); collector.finish(id, true);
  };
  try {
    add('first');
    for (let i = 0; i < 10; i++) {
      add('project' + i, 'other');
      add('member' + i, 'p', { ...team, memberId: 'other' });
      add('workspace' + i, 'p', { ...team, workspaceId: 'other' });
    }
    expect(store.db.prepare('SELECT count(*) AS n FROM design_card_proofs').get()).toEqual({ n: 25 });
    const bounded = new DesignProofCollector(store, normalize, png.length * 25);
    add('second', 'p', team, bounded);
    expect(designProofs(store, 'p', team)).toMatchObject([{ source: 'storage', image: null }, { sessionId: 'first', source: 'agent' }]);
    removeLocalProof(store, 'p', 'first', { ...team, memberId: 'other' });
    expect(designProofs(store, 'p', team)).toHaveLength(2);
    removeLocalProof(store, 'p', 'first', team);
    add('third', 'p', team, bounded);
    expect(designProofs(store, 'p', team)[0]?.source).toBe('agent');
    add('fourth', 'other', team, bounded);
    expect(designProofs(store, 'other', team)[0]?.source).toBe('agent');
  } finally { store.close(); }
});

it('requires separate browser permission, never returns pixels to the agent and honours later revocation', async () => {
  const { store, project, start, enable, proofs } = fixture();
  const policy = { projectId: project.id, enabled: true, origin: 'http://127.0.0.1:5182' };
  const bridge = new AgentBrowserBridge(store, async (origin, path, allowed, capture) => {
    expect(allowed()).toBe(true);
    capture?.(png);
    return { title: 'Sample', text: 'Sample', url: origin + path, readAt: new Date().toISOString(), truncated: false };
  });
  bridge.setProofCollector(proofs);
  await bridge.start();
  try {
    const session = start();
    setAgentBrowserPolicy(store, policy);
    const env = bridge.environment(session.id);
    const get = () => fetch(env.BRANCHLOOM_AGENT_BROWSER_URL + '?path=%2F&proof=1',
      { headers: { Authorization: 'Bearer ' + env.BRANCHLOOM_AGENT_BROWSER_TOKEN } });
    expect((await get()).status).toBe(409);
    enable();
    proofs.open(session);
    const result = await get();
    expect(result.status).toBe(200);
    expect(await result.text()).not.toContain('iVBOR');
    setAgentBrowserPolicy(store, { ...policy, enabled: false });
    store.finishSession(session.id, 'exited', 0);
    proofs.finish(session.id, true);
    expect(designProofs(store, project.id)[0]?.source).toBe('missing');
  } finally { bridge.close(); store.close(); }
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { checkedTeamManagerSettings } from '../../src/main/team-remote-client';
import { readTeamManagerSettings, saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember } from '../../src/main/team-workspace';

it('keeps one owner-selected manager profile per team across restart without granting member writes', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-settings-'));
  const database = join(root, 'studio.sqlite');
  let store = new StudioStore(database);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    const invite = createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer');
    const member = acceptTeamMemberInvite(store.db, invite.secret, 'Colleague');
    const initial = readTeamManagerSettings(store, owner.credential);
    expect(initial).toMatchObject({ workspaceId: owner.workspaceId, agentId: null,
      initiative: 'attentive', revision: 0 });
    const agent = store.agents().find((item) => item.enabled)!;
    expect(() => saveTeamManagerSettings(store, { credential: member.credential,
      expectedRevision: 0, agentId: agent.id, model: null, effort: null,
      initiative: 'balanced' })).toThrow('Only the team owner');
    const saved = saveTeamManagerSettings(store, { credential: owner.credential,
      expectedRevision: 0, agentId: agent.id, model: 'sample-model', effort: 'high',
      initiative: 'quiet' });
    expect(saved).toMatchObject({ agentId: agent.id, agentName: agent.name,
      model: 'sample-model', effort: 'high', initiative: 'quiet', revision: 1 });
    expect(readTeamManagerSettings(store, member.credential)).toEqual(saved);
    expect(() => saveTeamManagerSettings(store, { credential: owner.credential,
      expectedRevision: 0, agentId: agent.id, model: null, effort: null,
      initiative: 'attentive' })).toThrow('changed');
    expect(() => checkedTeamManagerSettings({ ...saved, agentId: null }, owner.workspaceId))
      .toThrow(/invalid team manager settings/i);
    store.close();
    store = new StudioStore(database);
    expect(readTeamManagerSettings(store, owner.credential)).toEqual(saved);
    revokeTeamMember(store.db, owner.credential, member.member.id);
    expect(() => readTeamManagerSettings(store, member.credential)).toThrow();
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('rejects unusable selections and rejects model settings without an agent', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-invalid-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    expect(() => saveTeamManagerSettings(store, { credential: owner.credential,
      expectedRevision: 0, agentId: null, model: 'orphan-model', effort: null,
      initiative: 'attentive' })).toThrow('Invalid');
    expect(() => saveTeamManagerSettings(store, { credential: owner.credential,
      expectedRevision: 0, agentId: store.agents()[0]!.id, model: null, effort: null,
      initiative: 'very-noisy' as 'attentive' })).toThrow('Invalid');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('serves the same checked setting to members but only accepts owner updates over HTTP', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-http-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const coordinator = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    const member = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret,
      'Colleague');
    const base = await coordinator.start();
    const read = await fetch(`${base}/v1/workspace/manager`, {
      headers: { Authorization: `Bearer ${member.credential}` } });
    expect(read.status).toBe(200);
    expect(checkedTeamManagerSettings(await read.json(), owner.workspaceId))
      .toMatchObject({ agentId: null, initiative: 'attentive', revision: 0 });
    const payload = { expectedRevision: 0, agentId: store.agents()[0]!.id,
      model: null, effort: null, initiative: 'balanced' };
    const post = (credential: string) => fetch(`${base}/v1/workspace/manager`, {
      method: 'POST', headers: { Authorization: `Bearer ${credential}`,
        'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    expect((await post(member.credential)).status).toBe(403);
    const saved = await post(owner.credential);
    expect(saved.status).toBe(200);
    expect(checkedTeamManagerSettings(await saved.json(), owner.workspaceId))
      .toMatchObject({ agentId: payload.agentId, initiative: 'balanced', revision: 1 });
    expect((await post(owner.credential)).status).toBe(409);
  } finally { await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

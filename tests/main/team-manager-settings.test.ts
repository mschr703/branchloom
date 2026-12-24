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
      initiative: 'attentive', memberQuestionsEnabled: false, revision: 0 });
    const agent = store.agents().find((item) => item.enabled)!;
    expect(() => saveTeamManagerSettings(store, { credential: member.credential,
      expectedRevision: 0, agentId: agent.id, model: null, effort: null,
      initiative: 'balanced' })).toThrow('Only the team owner');
    const saved = saveTeamManagerSettings(store, { credential: owner.credential,
      expectedRevision: 0, agentId: agent.id, model: 'sample-model', effort: 'high',
      initiative: 'quiet', memberQuestionsEnabled: true });
    expect(saved).toMatchObject({ agentId: agent.id, agentName: agent.name, agentKind: agent.kind, agentEnabled: true,
      model: 'sample-model', effort: 'high', initiative: 'quiet',
      memberQuestionsEnabled: true, revision: 1 });
    expect(readTeamManagerSettings(store, member.credential)).toEqual(saved);
    expect(initial).not.toHaveProperty('profileModel');
    // Members see the model that will run, also when the profile decides.
    store.saveAgent({ ...agent, model: 'profile-model' });
    expect(readTeamManagerSettings(store, member.credential)).toMatchObject({ model: 'sample-model', profileModel: 'profile-model' });
    store.saveAgent({ ...agent, model: null });
    expect(readTeamManagerSettings(store, member.credential)).toEqual({ ...saved, profileModel: null });
    expect(checkedTeamManagerSettings({ ...saved, agentKind: undefined }, owner.workspaceId).agentName).toBe(agent.name);
    expect(checkedTeamManagerSettings({ ...saved, agentEnabled: undefined }, owner.workspaceId).agentEnabled).toBeUndefined();
    // Older hosts leave the field out. A profile without a model says so explicitly.
    for (const profileModel of [undefined, null, 'm'.repeat(200)])
      expect(checkedTeamManagerSettings({ ...saved, profileModel }, owner.workspaceId).profileModel).toBe(profileModel);
    for (const invalid of [{ ...saved, agentEnabled: 'yes' }, { ...initial, agentEnabled: true },
      { ...saved, repliesSupported: 1 }, { ...saved, profileModel: 'm'.repeat(201) }, { ...saved, profileModel: ' ' },
      { ...saved, profileModel: 5 }, { ...initial, profileModel: 'profile-model' }]) {
      expect(() => checkedTeamManagerSettings(invalid, owner.workspaceId)).toThrow(/invalid team manager settings/i);
    }
    expect(() => checkedTeamManagerSettings({ ...saved, agentKind: 'unsupported' }, owner.workspaceId))
      .toThrow(/invalid team manager settings/i);
    const legacySave = saveTeamManagerSettings(store, { credential: owner.credential,
      expectedRevision: 1, agentId: agent.id, model: 'legacy-model', effort: 'high',
      initiative: 'quiet' });
    expect(legacySave).toMatchObject({ model: 'legacy-model', memberQuestionsEnabled: true, revision: 2 });
    expect(() => saveTeamManagerSettings(store, { credential: owner.credential,
      expectedRevision: 0, agentId: agent.id, model: null, effort: null,
      initiative: 'attentive' })).toThrow('changed');
    expect(() => checkedTeamManagerSettings({ ...saved, agentId: null }, owner.workspaceId))
      .toThrow(/invalid team manager settings/i);
    store.close();
    store = new StudioStore(database);
    expect(readTeamManagerSettings(store, owner.credential)).toEqual(legacySave);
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
      expectedRevision: 0, agentId: null, model: null, effort: null,
      initiative: 'attentive', memberQuestionsEnabled: true })).toThrow('Invalid');
    expect(() => saveTeamManagerSettings(store, { credential: owner.credential,
      expectedRevision: 0, agentId: store.agents()[0]!.id, model: null, effort: null,
      initiative: 'very-noisy' as 'attentive' })).toThrow('Invalid');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('migrates an existing manager selection with member questions disabled', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-migration-'));
  const database = join(root, 'studio.sqlite');
  let store = new StudioStore(database);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    const agent = store.agents().find((item) => item.enabled)!;
    store.db.exec(`DROP TABLE team_manager_settings;
      CREATE TABLE team_manager_settings (
        workspace_id TEXT PRIMARY KEY REFERENCES team_workspaces(id) ON DELETE CASCADE,
        agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        model TEXT, effort TEXT, initiative TEXT NOT NULL DEFAULT 'attentive'
          CHECK(initiative IN ('attentive','balanced','quiet')),
        revision INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
      );`);
    store.db.prepare(`INSERT INTO team_manager_settings
      (workspace_id, agent_id, model, effort, initiative, revision, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(owner.workspaceId, agent.id, null, null,
      'balanced', 7, '2026-12-01T00:00:00.000Z');
    store.close();
    store = new StudioStore(database);
    expect(readTeamManagerSettings(store, owner.credential)).toMatchObject({
      agentId: agent.id, initiative: 'balanced', revision: 7, memberQuestionsEnabled: false,
    });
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
      .toMatchObject({ agentId: null, initiative: 'attentive', revision: 0, repliesSupported: true });
    const payload = { expectedRevision: 0, agentId: store.agents()[0]!.id,
      model: null, effort: null, initiative: 'balanced', memberQuestionsEnabled: true };
    const post = (credential: string) => fetch(`${base}/v1/workspace/manager`, {
      method: 'POST', headers: { Authorization: `Bearer ${credential}`,
        'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    expect((await post(member.credential)).status).toBe(403);
    const saved = await post(owner.credential);
    expect(saved.status).toBe(200);
    expect(checkedTeamManagerSettings(await saved.json(), owner.workspaceId))
      .toMatchObject({ agentId: payload.agentId, initiative: 'balanced', agentEnabled: true, repliesSupported: true,
        memberQuestionsEnabled: true, revision: 1 });
    store.saveAgent({ ...store.agent(payload.agentId), enabled: false });
    const disabled = await fetch(`${base}/v1/workspace/manager`, { headers: { Authorization: `Bearer ${member.credential}` } });
    expect(checkedTeamManagerSettings(await disabled.json(), owner.workspaceId)).toMatchObject({
      agentId: payload.agentId, agentEnabled: false, repliesSupported: true, revision: 1,
    });
    store.saveAgent({ ...store.agent(payload.agentId), enabled: true });
    expect((await post(owner.credential)).status).toBe(409);
  } finally { await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('saves no level that the program of the manager does not have', () => {
  const store = new StudioStore(':memory:');
  try {
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', ownerName: 'Owner',
      projectId: store.createProject({ name: 'Synthetic project', path: tmpdir() }).id });
    const save = (kind: string, effort: 'max' | 'ultra') => saveTeamManagerSettings(store, { credential: owner.credential, agentId: store.agents().find(item => item.kind === kind)!.id,
      expectedRevision: readTeamManagerSettings(store, owner.credential).revision, model: null, effort, initiative: 'attentive' });
    expect(() => save('claude', 'ultra')).toThrow('höchstens');
    expect(save('claude', 'max').effort).toBe('max');
    expect(save('codex', 'ultra').effort).toBe('ultra');
  } finally { store.close(); }
});

import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { claudeFailures } from '../../src/shared/claude-failures';
import type { DeviceManagerSettings } from '../../src/shared/device-manager';
import type { PlanningInventory } from '../../src/shared/project-planning';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { planningProfile, rememberPlanningProfile } from '../../src/main/project-planning-profile';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { StudioStore } from '../../src/main/store';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { createTeamWorkspace } from '../../src/main/team-workspace';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'planning-profile-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const projectId = store.createProject({ name: 'Test', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const card = store.createCard({ projectId, columnId, title: 'Spiel starten', description: '' });
  const agent = store.saveAgent({ kind: 'codex', name: 'Manager', command: 'codex', args: [], enabled: true, model: 'test-model' });
  const scope = { projectId, team: { workspaceId: randomUUID(), expectedMemberId: randomUUID() } };
  const inventory: PlanningInventory = { cards: [{ id: card.id, title: card.title, columnId, column: 'Tasks', after: [], priority: 'none' }],
    digest: 'first', excluded: { completed: 0, locked: 0, archived: 0 }, canPlan: true, canApply: true };
  const remote = { projectPlanning: vi.fn(async () => inventory), checkProjectPlanning: vi.fn(async () => {}) };
  const config: DeviceManagerSettings = { projectId, workspaceId: scope.team.workspaceId, memberId: scope.team.expectedMemberId,
    revision: 1, agentId: agent.id, effort: 'high', profiles: [{ id: agent.id, name: agent.name, kind: 'codex', model: agent.model, efforts: ['high'] }],
    attempts: 0, limit: 3 };
  const manager = { settings: vi.fn(async () => config) };
  const launched = vi.fn();
  const runner: PlannerRunner = async (profile, _signal, _schema, _prompt, parse, _usage, _started, effort) => {
    launched(profile.id, profile.model, effort);
    return parse({ groups: [{ name: 'Spiel', reason: 'Einstieg', role: 'code', reviewer: 'qa', priority: 'high', items: [1] }],
      links: [], duplicates: [] });
  };
  const service = new ProjectPlanningService(store, remote, manager, runner);
  onTestFinished(() => { service.dispose(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  return { store, projectId, agent, scope, config, manager, remote, service, launched };
}

it('uses the explicit local workflow model and effort and rejects changed selections before any launch', async () => {
  const { store, service, projectId, agent, launched } = fixture();
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'planning-model', effort: 'medium' });
  const before = await service.handle({ action: 'read', projectId });
  expect(before.profile).toMatchObject({ origin: 'workflow', model: 'planning-model', effort: 'medium', agentId: agent.id });
  expect((await service.handle({ action: 'read', projectId, source: 'ideas' })).profile).toEqual(before.profile);
  const start = { projectId, action: 'start', agentId: agent.id, confirmed: true, digest: before.digest, goal: 'Ordnen' } as const;
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'planning-model', effort: 'high' });
  await expect(service.handle({ ...start, profileKey: before.profile!.key })).rejects.toThrow('Reload');
  expect(launched).not.toHaveBeenCalled();
  const current = await service.handle({ action: 'read', projectId });
  await service.handle({ ...start, profileKey: current.profile!.key });
  await vi.waitFor(() => expect(launched).toHaveBeenCalledExactlyOnceWith(agent.id, 'planning-model', 'high'));
});

it('only trusts a team host profile from this database with the exact loopback identity', async () => {
  const { store, projectId, agent, manager } = fixture();
  const host = createTeamWorkspace(store.db, { workspaceName: 'Local team', projectId, ownerName: 'Owner' });
  saveTeamManagerSettings(store, { credential: host.credential, agentId: agent.id, model: 'host-model',
    effort: 'medium', initiative: 'balanced', expectedRevision: 0 });
  const scope = { projectId, team: { workspaceId: host.workspaceId, expectedMemberId: host.owner.id } };
  const checkoutSession = vi.fn().mockResolvedValue({ memberId: host.owner.id, fingerprint: 'test' });
  const result = await planningProfile(store, scope, { checkoutSession }, manager);
  expect(result.profile).toMatchObject({ origin: 'team', agentId: agent.id, model: 'host-model', effort: 'medium' });
  expect(checkoutSession).toHaveBeenCalledWith(host.workspaceId, undefined, true);
  expect(manager.settings).not.toHaveBeenCalled();
  checkoutSession.mockResolvedValue({ memberId: randomUUID() });
  expect(await planningProfile(store, scope, { checkoutSession }, manager)).toEqual({ profileUnavailable: true });
});

it('resolves cloud manager settings for this member on this device and keeps selection and goal off the server', async () => {
  const { store, service, scope, agent, manager, config, launched, remote } = fixture();
  const data = await service.handle({ ...scope, action: 'read' });
  expect(manager.settings).toHaveBeenCalledWith({ projectId: scope.projectId, workspaceId: scope.team.workspaceId,
    memberId: scope.team.expectedMemberId });
  expect(data.profile).toMatchObject({ origin: 'device', agentId: agent.id, effort: 'high' });
  const start = { ...scope, action: 'start', agentId: agent.id, confirmed: true, digest: data.digest,
    goal: 'Private request', profileKey: data.profile!.key } as const;
  config.profiles[0]!.efforts = ['medium'];
  await expect(service.handle(start)).rejects.toThrow('Reload');
  expect(launched).not.toHaveBeenCalled();
  config.profiles[0]!.efforts = ['high'];
  await service.handle(start);
  await vi.waitFor(() => expect(launched).toHaveBeenCalledExactlyOnceWith(agent.id, 'test-model', 'high'));
  const calls = JSON.stringify([remote.projectPlanning.mock.calls, remote.checkProjectPlanning.mock.calls]);
  for (const local of [agent.id, start.goal, start.profileKey]) expect(calls).not.toContain(local);
  config.memberId = randomUUID();
  expect(await planningProfile(store, scope, {}, manager)).toEqual({ profileUnavailable: true });
});

it('never inherits a private workflow for team ideas and only remembers explicit planning consent for that member', async () => {
  const { store, scope, service, agent, config, manager, launched } = fixture();
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'other-model', effort: 'high' });
  config.agentId = null;
  const initial = await service.handle({ action: 'read', ...scope, source: 'ideas' });
  expect(initial.preferredAgentId).toBeUndefined();
  const start = { ...scope, action: 'start', digest: initial.digest, agentId: agent.id, rememberProfile: true, goal: '' } as const;
  await expect(service.handle({ ...start, confirmed: false } as never)).rejects.toThrow();
  expect((await service.handle({ ...scope, action: 'read' })).preferredAgentId).toBeUndefined();
  expect(launched).not.toHaveBeenCalled();
  await service.handle({ ...start, confirmed: true });
  await vi.waitFor(() => expect(launched).toHaveBeenCalledOnce());
  expect((await planningProfile(store, { ...scope, source: 'ideas' }, {}, manager)).profile)
    .toMatchObject({ origin: 'saved', agentId: agent.id, model: 'test-model', effort: 'low' });
  const another = { ...scope, team: { ...scope.team, expectedMemberId: randomUUID() } };
  expect((await planningProfile(store, another, {})).profile).toBeUndefined();
  config.agentId = agent.id;
  expect((await planningProfile(store, scope, {}, manager)).profile?.origin).toBe('device');
});

it('plans with Claude Code when it is the manager, at each level that this program has', async () => {
  const { store, service, scope, config, manager, projectId } = fixture();
  const claude = store.saveAgent({ kind: 'claude', name: 'Other', command: 'claude', args: [], enabled: true, model: null });
  store.saveWorkflowAgentSettings({ agentId: claude.id, model: null, effort: 'xhigh' });
  const data = await service.handle({ action: 'read', projectId });
  expect(data.profile).toMatchObject({ origin: 'workflow', agentId: claude.id, model: null, effort: 'xhigh' });
  expect(data.agents.find(item => item.id === claude.id)?.kind).toBe('claude');
  config.agentId = claude.id;
  config.effort = 'xhigh';
  config.profiles = [{ id: claude.id, name: claude.name, kind: 'claude', model: null, efforts: ['low', 'medium', 'high', 'xhigh'] }];
  expect((await planningProfile(store, scope, {}, manager)).profile).toMatchObject({ origin: 'device', agentId: claude.id, effort: 'xhigh' });
});

it('says why Claude Code could not plan and names nothing else', async () => {
  const { store, service, projectId, launched } = fixture();
  const claude = store.agents().find(item => item.kind === 'claude')!;
  const outcome = async (reason: string) => {
    launched.mockImplementation(() => { throw new Error(reason); });
    const { digest } = await service.handle({ action: 'read', projectId });
    const { jobId } = await service.handle({ action: 'start', projectId, digest, goal: '', agentId: claude.id, confirmed: true });
    const { error, cause } = await vi.waitFor(async () => {
      const state = await service.handle({ action: 'status', projectId });
      expect(state.status).toBe('failed');
      return state;
    });
    await service.handle({ action: 'discard', projectId, jobId: jobId! });
    return { error, cause };
  };
  expect(await outcome(claudeFailures.login)).toEqual({ error: 'agent', cause: 'login' });
  expect(await outcome('Something private')).toEqual({ error: 'agent', cause: undefined });
});

it('rejects a manager running an unsupported provider, without substituting a lone Codex profile', async () => {
  const { store, service, projectId, launched } = fixture();
  const other = store.saveAgent({ kind: 'gemini', name: 'Other', command: 'gemini', args: [], enabled: true, model: null });
  store.saveWorkflowAgentSettings({ agentId: other.id, model: null, effort: null });
  const data = await service.handle({ action: 'read', projectId });
  expect(data.profileUnavailable).toBe(true);
  expect(data.profileGap).toEqual({ origin: 'workflow', agentId: other.id });
  expect(data.preferredAgentId).toBeUndefined();
  expect(launched).not.toHaveBeenCalled();
});

it('says which saved choice is missing and where it was made', async () => {
  const { store, scope, agent, config, manager, projectId } = fixture();
  config.profiles = [];
  expect(await planningProfile(store, scope, {}, manager))
    .toEqual({ profileUnavailable: true, profileGap: { origin: 'device', agentId: agent.id } });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  store.saveAgent({ ...agent, enabled: false });
  expect(await planningProfile(store, { projectId }, {}))
    .toEqual({ profileUnavailable: true, profileGap: { origin: 'workflow', agentId: agent.id } });
});

it('names a level that planning does not have instead of lowering it', async () => {
  const { store, scope, agent, config, manager, projectId } = fixture();
  const host = createTeamWorkspace(store.db, { workspaceName: 'Local team', projectId, ownerName: 'Owner' });
  saveTeamManagerSettings(store, { credential: host.credential, agentId: agent.id, model: null,
    effort: 'max', initiative: 'balanced', expectedRevision: 0 });
  const checkoutSession = vi.fn().mockResolvedValue({ memberId: host.owner.id, fingerprint: 'test' });
  expect(await planningProfile(store, { projectId, team: { workspaceId: host.workspaceId, expectedMemberId: host.owner.id } }, { checkoutSession }))
    .toEqual({ profileUnavailable: true, profileGap: { origin: 'team', agentId: agent.id, level: 'max' } });
  config.effort = 'xhigh';
  expect(await planningProfile(store, scope, {}, manager))
    .toEqual({ profileUnavailable: true, profileGap: { origin: 'device', agentId: agent.id, level: 'xhigh' } });
});

it('keeps the reason next to the remembered choice that applies instead', async () => {
  const { store, scope, agent, config, manager } = fixture();
  const lou = store.saveAgent({ ...agent, id: undefined, name: 'Lou' });
  rememberPlanningProfile(store, scope, lou.id);
  config.profiles = [];
  const result = await planningProfile(store, scope, {}, manager);
  expect(result.profile).toMatchObject({ origin: 'saved', agentId: lou.id });
  expect(result.profileGap).toEqual({ origin: 'device', agentId: agent.id });
  // The manager was chosen first. A remembered profile that is off as well must not hide that.
  store.saveAgent({ ...lou, enabled: false });
  expect((await planningProfile(store, scope, {}, manager)).profileGap).toEqual({ origin: 'device', agentId: agent.id });
  config.agentId = null;
  expect(await planningProfile(store, scope, {}, manager))
    .toEqual({ profileUnavailable: true, profileGap: { origin: 'saved', agentId: lou.id } });
});

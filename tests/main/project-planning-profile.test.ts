import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { claudeFailures } from '../../src/shared/claude-failures';
import { deviceManagerErrors, type DeviceManagerSettings } from '../../src/shared/device-manager';
import type { PlanningInventory } from '../../src/shared/project-planning';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { saveIdea } from '../../src/main/ideas';
import { checkedTaskPlan, missingTasks } from '../../src/shared/idea-task-plan';
import { planningProfile, rememberPlanningProfile } from '../../src/main/project-planning-profile';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { setProjectRunPause } from '../../src/main/project-pause';
import { TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';
import { StudioStore } from '../../src/main/store';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { ReserveError } from '../../src/main/usage-reserve';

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

it('ignores the local workflow, shares an explicit planning choice, and rejects changed profiles before launch', async () => {
  const { store, service, projectId, agent, launched } = fixture();
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'planning-model', effort: 'medium' });
  expect((await service.handle({ action: 'read', projectId })).preferredAgentId).toBeUndefined();
  expect((await service.handle({ action: 'read', projectId, source: 'ideas' })).preferredAgentId).toBeUndefined();
  rememberPlanningProfile(store, { projectId }, agent.id);
  const before = await service.handle({ action: 'read', projectId });
  expect(before.profile).toMatchObject({ origin: 'saved', model: agent.model, effort: 'low', agentId: agent.id });
  expect((await service.handle({ action: 'read', projectId, source: 'ideas' })).profile).toEqual(before.profile);
  const start = { projectId, action: 'start', agentId: agent.id, confirmed: true, digest: before.digest, goal: 'Ordnen' } as const;
  store.saveAgent({ ...agent, model: 'planning-model' });
  await expect(service.handle({ ...start, profileKey: before.profile!.key })).rejects.toThrow('Reload');
  expect(launched).not.toHaveBeenCalled();
  const current = await service.handle({ action: 'read', projectId });
  await service.handle({ ...start, profileKey: current.profile!.key });
  await vi.waitFor(() => expect(launched).toHaveBeenCalledExactlyOnceWith(agent.id, 'planning-model', 'low'));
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
  rememberPlanningProfile(store, { projectId }, claude.id);
  const data = await service.handle({ action: 'read', projectId });
  expect(data.profile).toMatchObject({ origin: 'saved', agentId: claude.id, model: null, effort: 'low' });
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

it.each([
  [new Error(deviceManagerErrors.timeout), { error: 'timeout' }],
  [new Error(deviceManagerErrors.invalidAnswer), { error: 'answer' }],
  [new ReserveError('Reserve reached'), { error: 'reserve' }],
  [new Error(claudeFailures.limit), { error: 'agent', cause: 'limit' }],
  [new Error('Something private'), { error: 'agent' }],
] as const)('says why a draft is missing and names nothing else (%s)', async (reason, expected) => {
  const { store, scope, agent, remote } = fixture();
  const planner = new ProjectPlanningService(store, remote, undefined, async () => { throw reason; });
  onTestFinished(() => planner.dispose());
  const selection = { ...scope, source: 'ideas' as const, ideaIds: [] };
  const before = await planner.handle({ ...selection, action: 'prepareTasks' });
  const state = await planner.handle({ ...selection, action: 'draftTasks', confirmed: true, requestId: randomUUID(),
    digest: before.digest, agentId: agent.id, recipient: before.recipients![agent.id]!, text: 'Museum', message: '' });
  expect(state.status).toBe('failed');
  expect({ error: state.error, cause: state.cause }).toEqual({ cause: undefined, ...expected });
  expect(JSON.stringify(state)).not.toContain(reason.message);
  expect(planner.busy).toBe(false);
});

it('rejects a manager running an unsupported provider, without substituting a lone Codex profile', async () => {
  const { store, service, projectId, launched } = fixture();
  const other = store.saveAgent({ kind: 'gemini', name: 'Other', command: 'gemini', args: [], enabled: true, model: null });
  rememberPlanningProfile(store, { projectId }, other.id);
  const data = await service.handle({ action: 'read', projectId });
  expect(data.profileUnavailable).toBe(true);
  expect(data.profileGap).toEqual({ origin: 'saved', agentId: other.id });
  expect(data.preferredAgentId).toBeUndefined();
  expect(launched).not.toHaveBeenCalled();
});

it('says which saved choice is missing and where it was made', async () => {
  const { store, scope, agent, config, manager, projectId } = fixture();
  config.profiles = [];
  expect(await planningProfile(store, scope, {}, manager))
    .toEqual({ profileUnavailable: true, profileGap: { origin: 'device', agentId: agent.id } });
  rememberPlanningProfile(store, { projectId }, agent.id);
  store.saveAgent({ ...agent, enabled: false });
  expect(await planningProfile(store, { projectId }, {}))
    .toEqual({ profileUnavailable: true, profileGap: { origin: 'saved', agentId: agent.id } });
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

const node = (key: string, title: string, after: string[] = [], later = false) => ({
  key, title, result: title + ' sichtbar', test: 'Im Testlauf prüfen', after, later, priority: 'high', role: 'code',
});
const proposed = { concept: 'Fahrt im Zug', question: '', tasks: [
  node('ride', 'Zug hält am Bahnhof', ['seat']),
  node('seat', 'Zum Fensterplatz gehen'),
  node('cup', 'Eine Tasse bekommen', ['coffee']),
  node('coffee', 'Kaffee bestellen', ['seat'], true),
] };

it('keeps only explicit prerequisites, moves extras together and refuses cycles, dangling links and incomplete tasks', () => {
  const { tasks } = checkedTaskPlan(proposed);
  expect(tasks.map(task => task.key)).toEqual(['seat', 'ride', 'coffee', 'cup']);
  expect(tasks.filter(task => task.later).map(task => task.key)).toEqual(['coffee', 'cup']);
  expect(missingTasks(tasks.map(task => task.key === 'cup' ? { ...task, later: false } : task))).toEqual([tasks[2]]);
  for (const tasks of [
    [node('one', 'A', ['two']), node('two', 'B', ['one'])],
    [node('one', 'A', ['unknown'])], [node('one', 'A'), node('two', 'a')],
    [{ ...node('one', 'A'), test: '' }], [{ ...node('one', 'A'), priority: 'run' }],
  ]) expect(() => checkedTaskPlan({ ...proposed, tasks })).toThrow();
});

it('limits the local manager to reviewed text and revisions and does not create cards or inherit workflow settings', async () => {
  const { store, projectId, agent, remote } = fixture();
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'workflow-model', effort: 'high' });
  const note = (title: string) => saveIdea(store, { projectId, title, body: title + ' erklären', category: 'idea', turns: [] });
  const chosen = note('Aussichtspunkt');
  note('Andere Notiz');
  const sent = vi.fn();
  const run: PlannerRunner = async (profile, _signal, _schema, prompt, parse, _usage, _started, effort) => {
    sent(profile.id, profile.model, effort, prompt);
    return parse(proposed);
  };
  const planner = new ProjectPlanningService(store, remote, undefined, run);
  const scope = { projectId, source: 'ideas' } as const;
  const before = await planner.handle({ ...scope, action: 'prepareTasks', ideaIds: [chosen.id] });
  expect(before.taskText).toContain('Aussichtspunkt erklären');
  expect(before.taskText).not.toContain('Andere Notiz');
  expect(before.preferredAgentId).toBeUndefined();
  const call = { ...scope, action: 'draftTasks', ideaIds: [chosen.id] as string[], agentId: agent.id, recipient: before.recipients![agent.id]!,
    digest: before.digest, confirmed: true, requestId: randomUUID(), text: before.taskText!, message: '', remember: true } as const;
  await expect(planner.handle({ ...call, confirmed: false } as never)).rejects.toThrow();
  await expect(planner.handle({ ...call, recipient: 'changed' })).rejects.toThrow();
  const unsafe = await planner.handle({ ...call, text: 'password=hunter2-synthetic-secret' });
  expect(unsafe.error).toBe('unsafe');
  expect(sent).not.toHaveBeenCalled();
  const plan = await planner.handle(call);
  expect(plan.status).toBe('ready');
  expect(plan.profile?.origin).toBe('saved');
  expect(sent).toHaveBeenCalledExactlyOnceWith(agent.id, agent.model, 'low', expect.stringContaining('Aussichtspunkt erklären'));
  expect(sent.mock.calls[0]![3]).not.toContain('Andere Notiz');
  await planner.handle({ ...call, recipient: plan.recipients![agent.id]!, requestId: randomUUID(), plan: plan.taskPlan,
    message: 'Plane Kaffee für später.' });
  expect(sent.mock.calls[1]![3]).toContain('Plane Kaffee für später.');
  expect(sent.mock.calls[1]![3]).toContain('Zum Fensterplatz gehen');
  expect(store.snapshot(projectId).cards).toHaveLength(1);
  expect(store.snapshot(projectId).sessions).toEqual([]);
  expect(store.workflowAgentSettings().model).toBe('workflow-model');
  planner.dispose();
});

it('binds the private draft to the current team manager and checks the role before handing anything over', async () => {
  const { store, scope, config, manager, remote, agent } = fixture();
  const sent = vi.fn();
  const run: PlannerRunner = async (profile, _signal, _schema, prompt, parse, _usage, _started, effort) => {
    sent(profile.id, effort, prompt);
    return parse(proposed);
  };
  const planner = new ProjectPlanningService(store, remote, manager, run);
  const prepare = () => planner.handle({ ...scope, source: 'ideas', action: 'prepareTasks', ideaIds: [] });
  const before = await prepare();
  expect(before.profile).toMatchObject({ origin: 'device', agentId: agent.id, effort: 'high' });
  const call = { ...scope, action: 'draftTasks', source: 'ideas', ideaIds: [] as string[], confirmed: true, agentId: agent.id, recipient: before.recipients![agent.id]!,
    requestId: randomUUID(), digest: before.digest, text: 'Private project goal', message: '' } as const;
  config.agentId = null;
  expect((await prepare()).preferredAgentId).toBeUndefined();
  await expect(planner.handle(call)).rejects.toThrow('Reload');
  config.agentId = agent.id;
  const inventory = await remote.projectPlanning();
  remote.projectPlanning.mockResolvedValueOnce({ ...inventory, canPlan: false });
  await expect(planner.handle(call)).rejects.toThrow('Reload');
  expect(sent).not.toHaveBeenCalled();
  expect((await planner.handle(call)).taskPlan?.tasks).toHaveLength(4);
  expect(sent).toHaveBeenCalledExactlyOnceWith(agent.id, 'high', expect.stringContaining(call.text));
  const requests = JSON.stringify([remote.projectPlanning.mock.calls, remote.checkProjectPlanning.mock.calls]);
  expect(requests).not.toContain(call.text);
  expect(requests).not.toContain(agent.id);
  planner.dispose();
});

it.each(['move', 'source', 'pause', 'stop', 'disable'])('checks the selected passages and access around a local task draft (%s)', async action => {
  const { store, projectId, agent, remote } = fixture();
  const note = (title: string) => saveIdea(store, { projectId, title, body: title + ' erklären', category: 'idea', turns: [] });
  const one = note('Aussicht'), two = note('Abfahrt'), other = note('Außerhalb');
  const scope = { projectId, source: 'ideas' } as const, ideaIds = [one.id, two.id], requestId = randomUUID();
  const queue = { projectId, templateWorkflowId: null, activeWorkflowId: null, pauseReason: null };
  store.saveProjectQueue({ ...queue, state: 'running' });
  const launched = vi.fn();
  const planner = new ProjectPlanningService(store, remote, undefined, async (_agent, _signal, _schema, prompt, parse) => {
    launched(prompt);
    const board = store.snapshot(projectId);
    store.moveCard({ id: board.cards[0]!.id, columnId: board.columns[2]!.id });
    if (action === 'source') saveIdea(store, { ...two, body: 'Geschützter neuer Inhalt' });
    if (action === 'pause') setProjectRunPause(store, { projectId, paused: true });
    if (action === 'disable') store.saveAgent({ ...agent, enabled: false });
    if (action === 'stop') await planner.handle({ ...scope, action: 'stopTasks', requestId });
    return parse(proposed);
  });
  onTestFinished(() => planner.dispose());
  expect(await planner.handle({ ...scope, action: 'read' })).toMatchObject({ canPlan: false, canApply: false });
  const before = await planner.handle({ ...scope, action: 'prepareTasks', ideaIds });
  expect(before).toMatchObject({ canPlan: true, canApply: false, taskSources: [
    { id: one.id, text: 'Aussicht\nAussicht erklären' }, { id: two.id, text: 'Abfahrt\nAbfahrt erklären' },
  ] });
  const call = { ...scope, action: 'draftTasks', ideaIds, agentId: agent.id, recipient: before.recipients![agent.id]!,
    digest: before.digest, confirmed: true, requestId, text: before.taskText!, message: '' } as const;
  for (const ideaIds of [[], [two.id, one.id], [one.id, one.id], [one.id, 'bad']])
    await expect(planner.handle({ ...call, ideaIds })).rejects.toThrow();
  expect(launched).not.toHaveBeenCalled();
  saveIdea(store, { ...other, body: 'Nur eine fremde Änderung' });
  const result = await planner.handle(call);
  expect(launched).toHaveBeenCalledOnce();
  expect(launched.mock.calls[0]![0]).not.toContain('Außerhalb');
  expect(result.canApply).toBe(false);
  if (action === 'move' || action === 'source') {
    expect(result.status).toBe('ready');
    expect(result.taskPlan?.tasks).toHaveLength(4);
    if (action === 'source') expect(result.digest).toBe(before.digest);
    else expect(result.digest).not.toBe(before.digest);
    expect(result.taskChanges).toEqual(action === 'source' ? [two.id] : undefined);
    expect(JSON.stringify(result)).not.toContain('Geschützter neuer Inhalt');
    if (action === 'source') await expect(planner.handle(call)).rejects.toThrow('Reload');
  } else {
    expect(result.status).toBe('stopped');
    expect(result.taskPlan).toBeUndefined();
  }
  expect(store.snapshot(projectId).cards).toHaveLength(1);
  expect(planner.busy).toBe(false);
});

it('aborts the running manager on a denied periodic check and never consumes a late answer', async () => {
  const { store, scope, agent, remote } = fixture();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  let started!: (signal: AbortSignal) => void, finish!: () => void;
  const active = new Promise<AbortSignal>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const planner = new ProjectPlanningService(store, remote, undefined, async (_agent, signal, _schema, _prompt, parse) => {
    started(signal);
    await gate;
    return parse(proposed);
  });
  onTestFinished(() => { vi.useRealTimers(); planner.dispose(); finish(); });
  const selection = { ...scope, source: 'ideas' as const, ideaIds: [] };
  const before = await planner.handle({ ...selection, action: 'prepareTasks' });
  const answer = planner.handle({ ...selection, action: 'draftTasks', confirmed: true, requestId: randomUUID(),
    digest: before.digest, agentId: agent.id, recipient: before.recipients![agent.id]!, text: 'Private goal', message: '' });
  const signal = await active;
  remote.projectPlanning.mockClear();
  remote.checkProjectPlanning.mockRejectedValueOnce(new TeamRemoteAccessDeniedError(403));
  await vi.advanceTimersByTimeAsync(4000);
  expect(signal.aborted).toBe(true);
  expect(remote.projectPlanning).not.toHaveBeenCalled();
  finish();
  const result = await answer;
  expect(result.status).toBe('stopped');
  expect(result.taskPlan).toBeUndefined();
  expect(planner.busy).toBe(false);
});

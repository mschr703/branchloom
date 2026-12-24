import { randomUUID } from 'node:crypto';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { PrivateAnswer, runPrivateChat } from '../../src/main/cloud-private-chat';
import { DeviceManagerService } from '../../src/main/device-manager';
import { StudioStore } from '../../src/main/store';
import { suggestedAdvisor } from '../../src/main/suggested-advisor';
import { isTextAdvisor } from '../../src/main/text-advisor';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionSecret } from '../../src/main/team-connection-store';
import { deviceManagerErrors as errors } from '../../src/shared/device-manager';

const answer = (text: string, more: Partial<PrivateAnswer> = {}): PrivateAnswer =>
  ({ answer: text, basis: 'talk', citedCards: [], organizeGoal: '', openCards: [], ...more });

/** An owner whose cards have descriptions, on a device with the profiles that every installation starts with. */
function fixture(role: 'owner' | 'admin' = 'owner') {
  const store = new StudioStore(':memory:');
  const scope = { workspaceId: randomUUID(), memberId: randomUUID(), projectId: randomUUID() };
  const { workspaceId, memberId, projectId } = scope;
  const [codex, claude] = (['codex', 'claude'] as const).map(kind => store.agents().find(agent => agent.kind === kind)!) as [ReturnType<StudioStore['agents']>[number], ReturnType<StudioStore['agents']>[number]];
  const origin = 'https://synthetic.example';
  const secret: TeamConnectionSecret = { workspaceId, memberId, role, displayName: 'Synthetic owner', coordinatorUrl: origin + '/cloud', credential: 'x'.repeat(43) };
  const project = { id: projectId, name: 'Synthetic work', archived: false, canEditDraft: true, canManageTask: true, canStartAgent: true, canShareResult: true, canAcceptPlan: true, canProposePlan: true };
  const columnId = randomUUID();
  const card = { id: randomUUID(), title: 'Waterwheel', columnId, revision: 1 };
  const remote = {
    workspace: vi.fn(async () => ({ workspaceName: 'Workspace', member: { workspaceId, id: memberId, role, revokedAt: null, displayName: 'Synthetic owner' }, projects: [project] })),
    board: vi.fn(async () => ({ projectName: project.name, recentMemberRuns: [], projectPauseState: 'active', truncated: false, columns: [{ id: columnId, name: 'Planning' }], cards: [card] })),
    cardBrief: vi.fn(), postProjectMessage: vi.fn(),
    projectMembers: vi.fn(async () => [{ id: memberId, role, displayName: 'Synthetic owner', projectAccess: 'edit', canManageTask: true, canStartAgent: true }]),
    teamManagerSettings: vi.fn(async () => ({ workspaceId, repliesSupported: false })),
    teamManagerCoordination: vi.fn(async () => ({ workspaceId, projectId, canManage: true, canAnalyze: false, truncated: false, proposals: [], groups: [] })),
    teamManagerDeputy: vi.fn(async (): Promise<unknown> => ({ ...scope, revision: 0, assignment: null })),
  };
  const run = vi.fn<typeof runPrivateChat>().mockResolvedValue(answer('Hello.'));
  const suggest = vi.fn<typeof suggestedAdvisor>(agents => agents.find(agent => agent.kind === 'claude'));
  const service = new DeviceManagerService(store, { get: async () => ({ ...secret }) }, remote as unknown as TeamRemoteClient,
    origin, undefined, 'win32', undefined, run, suggest);
  onTestFinished(() => { service.dispose(); store.close(); });
  /** What saving the profile under „Manager und Agenten“ leaves behind. */
  const choose = (agentId: string) => store.db.prepare('INSERT INTO device_manager_profiles(scope,agent_id,revision) VALUES (?, ?, 1)').run(service['key'](scope), agentId);
  const open = async (audience?: 'team') => (await service.cloudPrivateChat({ ...scope, audience, action: 'open' }))!;
  const ask = async (ticket: string, agentId: string, question: string, audience?: 'team', cardId?: string) =>
    (await service.cloudPrivateChat({ ...scope, audience, action: 'ask', ticket, agentId, question, cardId, confirmed: true }))!;
  return { store, scope, service, suggest, remote, run, codex, claude, card, choose, open, ask };
}

it('answers a question from the team chat with the chosen team manager and without any description', async () => {
  const f = fixture();
  f.choose(f.codex.id);
  const view = await f.open('team');
  expect(view).toMatchObject({ agentId: f.codex.id, descriptions: 'team' });
  expect(view).not.toHaveProperty('suggested');
  f.run.mockImplementation(async (_agent, _signal, prompt) => {
    const id = /"id":"([^"]+)","title":"Waterwheel"/.exec(prompt)?.[1] ?? '';
    return answer('Start with Waterwheel.', { basis: 'project', citedCards: [id], openCards: [id] });
  });
  const reply = await f.ask(view.ticket, f.codex.id, 'Which card should we do next?', 'team');
  expect(reply).toMatchObject({ answer: 'Start with Waterwheel.', finding: { basis: 'project', cards: [{ id: f.card.id }] } });
  const prompt = f.run.mock.calls[0]![2];
  expect(f.run.mock.calls[0]![0].id).toBe(f.codex.id);
  expect(prompt).toContain('may then post it there');
  expect(prompt).not.toContain('Nobody else sees it.');
  expect(prompt).toContain('meant for the whole team');
  expect(f.remote.cardBrief).not.toHaveBeenCalled();
  expect(f.remote.postProjectMessage).not.toHaveBeenCalled();
});

it('never appoints a team manager by itself, it only names the profile that fits', async () => {
  const f = fixture();
  const view = await f.open('team');
  expect(view).toMatchObject({ agentId: null, suggested: f.claude.id });
  await expect(f.ask(view.ticket, f.claude.id, 'Hello?', 'team')).rejects.toThrow(errors.input);
  const again = await f.open('team');
  await expect(f.service.cloudPrivateChat({ ...f.scope, audience: 'team', action: 'select', ticket: again.ticket, agentId: f.claude.id })).rejects.toThrow(errors.input);
  expect(f.run).not.toHaveBeenCalled();
});

it('refuses a member who is neither the owner nor the accepted deputy', async () => {
  const f = fixture('admin');
  await expect(f.open('team')).rejects.toThrow(errors.denied);
  // The own private conversation does not depend on that.
  await expect(f.open()).resolves.toMatchObject({ descriptions: 'included' });
});

it('lets the accepted deputy answer with the profile of this device, only while the deputyship runs', async () => {
  const f = fixture('admin');
  const assignment = { id: randomUUID(), ownerId: randomUUID(), ownerName: 'Owner', deputyId: f.scope.memberId, deputyName: 'Synthetic owner', expiresAt: Date.now() + 60_000, active: true };
  const grant = { ...f.scope, revision: 2, assignment };
  f.remote.teamManagerDeputy.mockImplementation(async () => grant);
  await expect(f.open('team')).rejects.toThrow(errors.denied);
  f.store.db.prepare('INSERT INTO device_manager_profiles(scope,agent_id,revision) VALUES (?, ?, 1)').run(f.service['key'](f.scope, grant), f.claude.id);
  const view = await f.open('team');
  expect(view.agentId).toBe(f.claude.id);
  assignment.active = false;
  await expect(f.ask(view.ticket, f.claude.id, 'Hello?', 'team')).rejects.toThrow(errors.denied);
  expect(f.run).not.toHaveBeenCalled();
});

it('keeps the private conversation and the answers for the team apart', async () => {
  const f = fixture();
  f.choose(f.codex.id);
  const own = await f.open(), team = await f.open('team');
  await f.ask(own.ticket, own.agentId!, 'Hello, this stays with me.');
  await f.ask(team.ticket, team.agentId!, 'Hello team.', 'team');
  expect(f.run.mock.calls[1]![2]).not.toContain('this stays with me');
  await expect(f.ask(own.ticket, own.agentId!, 'Hello?', 'team')).rejects.toThrow(errors.changed);
});

it('leaves the private conversation alone when the person appoints a team manager', async () => {
  const f = fixture();
  const own = await f.open();
  await f.service.save({ ...f.scope, agentId: f.codex.id, expectedRevision: 0 });
  // The person still sees Claude next to the question. That profile answers, even though another one would be offered by now.
  f.suggest.mockImplementation(agents => agents.find(agent => agent.kind === 'codex'));
  const first = await f.ask(own.ticket, f.claude.id, 'Remember the number seven.');
  expect(f.run.mock.calls[0]![0].id).toBe(f.claude.id);
  let finish!: (value: PrivateAnswer) => void;
  f.run.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const second = f.ask(first.ticket, f.claude.id, 'Which number was it?');
  await vi.waitFor(() => expect(f.run).toHaveBeenCalledTimes(2));
  await f.service.save({ ...f.scope, agentId: f.claude.id, expectedRevision: 1 });
  expect(f.run.mock.calls[1]![1].aborted).toBe(false);
  finish(answer('Seven.'));
  expect(await second).toMatchObject({ answer: 'Seven.' });
  expect(f.run.mock.calls[1]![2]).toContain('Remember the number seven.');
});

it('ends an answer for the team when another team manager is appointed', async () => {
  const f = fixture();
  f.choose(f.codex.id);
  const view = await f.open('team');
  f.run.mockImplementationOnce((_agent, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  const running = f.ask(view.ticket, f.codex.id, 'Hello?', 'team');
  running.catch(() => undefined);
  await vi.waitFor(() => expect(f.run).toHaveBeenCalledOnce());
  await f.service.save({ ...f.scope, agentId: f.claude.id, expectedRevision: 1 });
  await expect(running).rejects.toThrow();
  await expect(f.ask(view.ticket, f.codex.id, 'Hello?', 'team')).rejects.toThrow(errors.changed);
});

it('stops answering for the team as soon as the manager profile changes', async () => {
  const f = fixture();
  f.choose(f.codex.id);
  const view = await f.open('team');
  f.store.db.prepare('UPDATE device_manager_profiles SET agent_id=?, revision=revision+1').run(f.claude.id);
  await expect(f.ask(view.ticket, f.codex.id, 'Hello?', 'team')).rejects.toThrow(errors.changed);
  expect(f.run).not.toHaveBeenCalled();
});

it('offers a profile in the private conversation and keeps it once a question was sent', async () => {
  const f = fixture();
  const view = await f.open();
  expect(view).toMatchObject({ agentId: f.claude.id, suggested: f.claude.id });
  const rows = () => f.store.db.prepare('SELECT count(*) FROM device_manager_profiles').pluck().get();
  expect(rows()).toBe(0);
  const next = await f.ask(view.ticket, f.claude.id, 'Hello');
  expect(next).toMatchObject({ agentId: f.claude.id, answer: 'Hello.' });
  expect(next).not.toHaveProperty('suggested');
  expect(rows()).toBe(1);
  expect(await f.open()).not.toHaveProperty('suggested');
  // A saved choice that is gone is named. Nothing takes its place.
  f.store.db.prepare('UPDATE agents SET enabled=0 WHERE id=?').run(f.claude.id);
  expect(await f.open()).toMatchObject({ agentId: null, missingAgentId: f.claude.id });
});

it('suggests only a program that this device has, first the one that already manages', () => {
  const f = fixture(), agents = f.store.agents().filter(isTextAdvisor);
  const both = { codexStatus: 'found', claudeStatus: 'found' } as const;
  expect(suggestedAdvisor(agents, null, { codexStatus: 'missing', claudeStatus: 'found' })?.id).toBe(f.claude.id);
  expect(suggestedAdvisor(agents, null, { codexStatus: 'found', claudeStatus: 'missing' })?.id).toBe(f.codex.id);
  expect(suggestedAdvisor(agents, null, { codexStatus: 'missing', claudeStatus: undefined })).toBeUndefined();
  expect(suggestedAdvisor(agents, f.codex.id, both)?.id).toBe(f.codex.id);
  expect(suggestedAdvisor(agents, f.codex.id, { ...both, codexStatus: 'missing' })?.id).toBe(f.claude.id);
  const planner = { ...f.codex, id: randomUUID(), role: 'management' as const };
  expect(suggestedAdvisor([...agents, planner], null, both)?.id).toBe(planner.id);
});

it('knows what was said before in the team chat, but never hands on a line with a secret or uses it in the private conversation', async () => {
  const f = fixture();
  f.choose(f.codex.id);
  const chat = [{ author: 'Jonas', text: 'The Waterwheel has to be ready on Friday.' }, { author: 'Jonas', text: `The key is ${'sk-ant-api03-' + 'a'.repeat(93)}AA` }];
  const team = await f.open('team');
  await f.service.cloudPrivateChat({ ...f.scope, audience: 'team', action: 'ask', ticket: team.ticket, agentId: f.codex.id, question: 'What does he mean?', confirmed: true, chat });
  const own = await f.open();
  await f.service.cloudPrivateChat({ ...f.scope, action: 'ask', ticket: own.ticket, agentId: own.agentId!, question: 'What does he mean?', confirmed: true, chat });
  const [prompt, privately] = f.run.mock.calls.map(call => call[2]);
  expect(prompt).toContain('ready on Friday');
  expect(prompt).not.toContain('sk-ant-api03');
  expect(privately).not.toContain('ready on Friday');
});

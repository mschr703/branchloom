import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeviceManagerService } from '../../src/main/device-manager';
import type { runDeviceManager } from '../../src/main/device-manager-cli';
import { runTeamSpecialist, teamSpecialistPrompt } from '../../src/main/team-manager-specialist-cli';
import { CustomRoles } from '../../src/main/custom-roles';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore, type TeamConnectionSecret } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { checkedManagerProposals } from '../../src/main/team-manager-response';
import type { TeamManagerSettings } from '../../src/main/team-manager-settings';
import { TeamRemoteClient, type CollaborativeTeamBoard, type TeamProjectMember } from '../../src/main/team-remote-client';
import { deviceManagerErrors as errors } from '../../src/shared/device-manager';
import { checkedReviewCommand } from '../../src/shared/manager-review-task';
import type { DeviceManagerScope, StartDeviceManager } from '../../src/shared/device-manager';
import type { DeviceManagerResult } from '../../src/shared/device-manager-cli';
import type { TeamManagerCoordinationOverview } from '../../src/shared/team-manager-coordination';

const origin = 'https://synthetic.example';
const question = 'Welche Karten gehören zusammen?';
const answer = 'Die Karten zur Anmeldung und zur Sitzungsdauer betreffen dieselbe Schnittstelle.';
const result: DeviceManagerResult = { answer, references: [2, 1], proposals: [{ cards: [1, 2], relation: 'interface' }] };
const stamp = '2026-01-01T10:00:00.000Z';
const identity = (): DeviceManagerScope => ({ workspaceId: randomUUID(), projectId: randomUUID(), memberId: randomUUID() });
let store: StudioStore;
let service: DeviceManagerService;
let directory: string | undefined;
afterEach(() => {
  vi.unstubAllEnvs();
  service?.dispose();
  vi.useRealTimers();
  if (store?.db.open) store.close();
  if (directory) rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  directory = undefined;
});

function fixture(scope = identity(), file = ':memory:') {
  store = new StudioStore(file);
  const { workspaceId, projectId, memberId } = scope;
  const connection: TeamConnectionSecret = { workspaceId, memberId, role: 'owner', displayName: 'Owner Example',
    coordinatorUrl: origin + '/cloud', credential: 'x'.repeat(43) };
  const connections = { get: vi.fn(async (id: string) => id === workspaceId ? structuredClone(connection) : null) };
  const workspace: Awaited<ReturnType<TeamRemoteClient['workspace']>> = {
    workspaceName: 'Example Workspace',
    member: { workspaceId, id: memberId, role: 'owner', displayName: connection.displayName, revokedAt: null },
    projects: [{ id: projectId, name: 'Example Project', canAcceptPlan: true, canEditDraft: true, canStartAgent: true,
      canManageTask: true, canShareResult: true, canProposePlan: true }],
  };
  const roster: TeamProjectMember[] = [
    { id: memberId, displayName: connection.displayName, role: 'owner', roleRevision: 1, projectAccess: 'edit',
      canManageTask: true, canEditDraft: true, canStartAgent: true },
    { id: randomUUID(), displayName: 'Alice Example', role: 'viewer', roleRevision: 0, projectAccess: 'read',
      canManageTask: false, canEditDraft: false, canStartAgent: false },
  ];
  const manager: TeamManagerSettings = { workspaceId, agentId: null, agentName: null, initiative: 'attentive',
    revision: 0, repliesSupported: false, model: null, effort: null, memberQuestionsEnabled: false, updatedAt: null };
  const overview: TeamManagerCoordinationOverview = { workspaceId, projectId, canManage: true,
    canAnalyze: false, truncated: false, proposals: [], groups: [] };
  const columnId = randomUUID();
  const board: CollaborativeTeamBoard = {
    projectName: workspace.projects[0]!.name, observedAt: stamp, queueState: 'off', projectPauseState: 'active',
    columns: [{ id: columnId, name: 'Planung' }], recentMemberRuns: [], truncated: false,
    cards: ['Anmeldung', 'Sitzungsdauer'].map((title, index) => ({ id: randomUUID(), columnId, title,
      revision: 4 + index, priority: 'none', planningArea: 'Not for the model', nextStep: 'Private draft',
      runningSince: null, memberRun: null, completedAt: null, assigneeMemberId: roster[1]!.id, plannedDueDate: null })),
  };
  const remote = {
    workspace: vi.fn(async () => structuredClone(workspace)),
    board: vi.fn(async () => structuredClone(board)),
    projectMembers: vi.fn(async () => structuredClone(roster)),
    teamManagerSettings: vi.fn(async () => structuredClone(manager)),
    teamManagerCoordination: vi.fn(async () => structuredClone(overview)),
  };
  const run = vi.fn<typeof runDeviceManager>().mockResolvedValue(result);
  const review = vi.fn<typeof runTeamSpecialist>().mockImplementation(async (_agent, _signal, task) => ({
    role: task.role, observation: 'Die Abnahmekriterien sind noch offen.',
    question: task.role === 'design' ? 'Sind die Bedienelemente per Tastatur erreichbar?' : 'Welche Daten sind für die Anmeldung erforderlich?',
  }));
  service = new DeviceManagerService(store, connections, remote, origin, run, 'win32', review);
  const agent = store.agents().find(a => a.kind === 'codex')!;
  const enable = () => service.save({ ...scope, expectedRevision: 0, agentId: agent.id });
  const preview = (text = question) => service.preview({ ...scope, question: text });
  const approval = async (): Promise<StartDeviceManager> =>
    ({ ...scope, question, confirmed: true, approval: (await preview()).approval });
  return { scope, connections, connection, workspace, roster, manager, board, overview, remote, run, agent, review, enable, preview, approval };
}
type Fixture = ReturnType<typeof fixture>;
it('lets Claude Code speak for the manager, with each level and without naming a model', async () => {
  const f = fixture();
  const claude = store.agents().find(a => a.kind === 'claude')!;
  const save = { ...f.scope, agentId: claude.id };
  // Codex ties its levels to a model. This program takes them with the model that it uses by itself.
  expect(await service.save({ ...save, expectedRevision: 0, effort: 'xhigh' })).toMatchObject({ agentId: claude.id, effort: 'xhigh' });
  await expect(service.save({ ...save, expectedRevision: 1, effort: 'max' as never })).rejects.toThrow(errors.input);
  await service.start(await f.approval());
  expect(f.run.mock.calls[0]![0]).toMatchObject({ agent: { id: claude.id, kind: 'claude', model: null }, effort: 'xhigh' });
  const { approval } = await f.preview();
  store.saveAgent({ ...claude, args: ['--dangerously-skip-permissions'] });
  await expect(service.start({ ...f.scope, question, approval, confirmed: true })).rejects.toThrow(errors.profile);
  expect(f.run).toHaveBeenCalledOnce();
});

it('preserves the profile, binds an advertised level to consent and never downgrades it silently', async () => {
  directory = mkdtempSync(join(tmpdir(), 'branchloom-manager-effort-'));
  vi.stubEnv('CODEX_HOME', directory);
  const f = fixture();
  const model = 'test-managed';
  const profile = store.saveAgent({ ...f.agent, model });
  const save = { ...f.scope, agentId: profile.id, expectedRevision: 1, effortModel: model, effort: 'xhigh' as const };
  await f.enable();
  await expect(service.save(save)).rejects.toThrow(errors.changed);
  const catalog = (age = 0) => writeFileSync(join(directory!, 'models_cache.json'), JSON.stringify({
    fetched_at: new Date(Date.now() - age).toISOString(),
    models: [{ slug: model, supported_reasoning_levels: [{ effort: 'xhigh' }, { effort: 'high' }, { effort: 'ultra' }] }],
  }));
  catalog();
  expect((await service.settings(f.scope)).profiles.find(item => item.id === profile.id)?.efforts).toEqual(['high', 'xhigh']);
  await expect(service.save({ ...save, effort: 'low' })).rejects.toThrow(errors.changed);
  await expect(service.save({ ...save, effort: 'max' as never })).rejects.toThrow(errors.input);
  await expect(service.save({ ...save, effortModel: 'other-model' })).rejects.toThrow(errors.changed);
  expect(await service.save(save)).toMatchObject({ agentId: profile.id, revision: 2, effort: 'xhigh' });
  const preview = await f.preview();
  expect(preview.effort).toBe('xhigh');
  await service.start({ ...f.scope, question, confirmed: true, approval: preview.approval });
  expect(f.run.mock.calls[0]![0]).toMatchObject({ agent: { id: profile.id, model }, effort: 'xhigh' });
  const stale = await f.approval();
  catalog(25 * 60 * 60 * 1000);
  await expect(service.start(stale)).rejects.toThrow(errors.changed);
  expect(f.run).toHaveBeenCalledOnce();
  expect(await service.settings(f.scope)).toMatchObject({ effort: 'xhigh' });
  expect(await service.save({ ...f.scope, agentId: profile.id, expectedRevision: 2, effort: null })).not.toHaveProperty('effort');
  await service.start(await f.approval());
  expect(f.run.mock.calls[1]![0]).not.toHaveProperty('effort');
});

async function delegate(f: Fixture, patch: Partial<import('../../src/shared/manager-delegation').ManagerDelegation> = {}) {
  return service.save({ ...f.scope, agentId: f.agent.id, expectedRevision: 1, delegation: { confirmed: true,
    revision: 0, policy: { roles: ['design', 'disclosure'], actions: ['question', 'handoff'], calls: 5, repeats: 1, seconds: 90, ...patch } } });
}

const mission = 'Achte bei der Tastaturbedienung auf den sichtbaren Fokus.';
async function addDesignGuidance(f: Fixture, agentId: string) {
  const { workspaceId, memberId, projectId } = f.scope;
  const roles = new CustomRoles(store, { ...f.remote, checkoutSession: async () => ({ memberId }) } as unknown as TeamRemoteClient);
  return roles.handle({ team: { workspaceId, expectedMemberId: memberId }, projectId, revision: 0, action: 'save',
    role: { agentId, advisor: 'design', mode: 'context', name: 'Fokusprüfung', mission, tools: [], skills: [] } });
}

async function designerFixture() {
  const f = fixture();
  await f.enable();
  await delegate(f, { calls: 1, repeats: 0, roles: ['design'], actions: ['question'], seconds: 180 });
  const designer = store.saveAgent({ ...f.agent, id: undefined, role: 'design', name: 'Design' });
  f.board.cards[1]!.title = 'Shop';
  const ask = 'Wie lässt sich die Tastaturbedienung im Shop prüfen?';
  const request = (preview: Awaited<ReturnType<Fixture['preview']>>) => service.start({
    ...f.scope, question: ask, confirmed: true, approval: preview.approval, specialistDecision: preview.specialistDecision });
  return { ...f, designer, request, ask };
}

it('keeps legacy assignments unchanged and routes private role notes only to their assigned reviewer', async () => {
  const f = await designerFixture();
  const first = await f.preview(f.ask);
  expect(first.specialists![0]!.task).not.toHaveProperty('guidance');
  await addDesignGuidance(f, f.designer.id);
  await expect(f.request(first)).rejects.toThrow(errors.changed);
  const second = await f.preview(f.ask);
  expect(second.specialists![0]!.task.guidance).toContain(mission);
  expect(second.specialists).toHaveLength(1);
  await f.request(second);
  expect(teamSpecialistPrompt(f.review.mock.calls[0]![2])).toContain(mission);
  expect(JSON.stringify(f.run.mock.calls[0])).not.toContain(mission);
  store.saveAgent({ ...f.designer, enabled: false });
  store.saveAgent({ ...f.agent, id: undefined, role: 'design', name: 'Another designer' });
  expect((await f.preview(f.ask)).specialists![0]!.task).not.toHaveProperty('guidance');
});

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1')('consults a real bounded specialist with private project guidance', async () => {
  const f = await designerFixture();
  await addDesignGuidance(f, f.designer.id);
  f.review.mockImplementationOnce(runTeamSpecialist);
  const offer = await f.preview(f.ask);
  expect(offer.specialistDecision).toBeTruthy();
  expect(offer.specialists![0]!.task.guidance).toContain(mission);
  const response = await f.request(offer);
  expect(response.specialists![0]!.question).toMatch(/\?$/);
  expect(response.delegation).toMatchObject({ used: 1, recent: [{ action: 'question', role: 'design', status: 'answered' }] });
  expect(f.review).toHaveBeenCalledOnce();
  expect(JSON.stringify(f.run.mock.calls[0])).not.toContain(mission);
}, 210_000);

it.runIf(process.env.JARVIS_STUDIO_LIVE_CODEX === '1')('answers with a real specialist and real device manager under a single grant', async () => {
  const f = await designerFixture();
  await addDesignGuidance(f, f.designer.id);
  const original = structuredClone(f.board);
  service.dispose();
  // Synthetic remote reads and an in-memory profile library. Both CLI calls use the production runner.
  service = new DeviceManagerService(store, f.connections, f.remote, origin);
  const offer = await f.preview(f.ask);
  expect(offer.specialistDecision).toBeTruthy();
  const response = await f.request(offer);
  expect(response.answer.trim().length).toBeGreaterThan(10);
  expect(response.references).toContain(original.cards[1]!.id);
  expect(response.specialists).toHaveLength(1);
  expect(response.specialists![0]!.question).toMatch(/\?$/);
  expect(response.attempts).toEqual(2);
  expect(response.delegation).toMatchObject({ used: 1, recent: [{ action: 'question', role: 'design', status: 'answered' }] });
  expect(f.board).toEqual(original);
  expect(f.run).not.toHaveBeenCalled();
  expect(f.review).not.toHaveBeenCalled();
  console.info(JSON.stringify({ specialist: response.specialists![0]!.question, manager: response.answer,
    attempts: response.attempts, cited: response.references.length, usage: [response.specialists![0]!.tokens, response.managerTokens] }));
}, 210_000);

it('keeps delegation off by default and enforces project, discipline, rolling budget and repeat limits independently', async () => {
  const f = fixture();
  await f.enable();
  store.saveAgent({ ...f.agent, id: undefined, role: 'review', name: 'Specialist' });
  const ask = 'Wer braucht Zugriff?';
  const manual = await f.preview(ask);
  expect(manual.specialists).toHaveLength(1);
  expect(manual.specialistDecision).toBeUndefined();
  await expect(service.start({ ...f.scope, question: ask, confirmed: true, approval: manual.approval,
    specialistDecision: randomUUID() })).rejects.toThrow(errors.input);
  await expect(delegate(f, { calls: 10 })).rejects.toThrow(errors.input);
  await expect(delegate(f, { euros: 1 } as never)).rejects.toThrow(errors.input);
  const other = { ...f.scope, projectId: randomUUID() };
  f.workspace.projects.push({ ...f.workspace.projects[0]!, id: other.projectId });
  await delegate(f, { calls: 2, roles: ['disclosure'], actions: ['question'], repeats: 0 });
  f.remote.teamManagerCoordination.mockResolvedValueOnce({ ...f.overview, projectId: other.projectId });
  expect((await service.settings(other)).delegation).toBeUndefined();
  await expect(delegate(f)).rejects.toThrow(errors.changed);
  const request = async () => {
    const preview = await f.preview(ask);
    expect(preview.specialistDecision).toBeTruthy();
    return service.start({ ...f.scope, question: ask, confirmed: true, approval: preview.approval,
      specialistDecision: preview.specialistDecision });
  };
  expect((await request()).delegation).toMatchObject({ used: 1, recent: [{ action: 'question', role: 'disclosure', status: 'answered' }] });
  expect((await f.preview(ask)).delegationBlocked).toBe(true);
  await expect(request()).rejects.toThrow(errors.limit);
  f.board.cards[0]!.id = randomUUID();
  expect((await f.preview(ask)).delegationBlocked).toBeUndefined();
  expect((await request()).delegation?.used).toBe(2);
  await expect(request()).rejects.toThrow(errors.limit);
  expect(f.review).toHaveBeenCalledTimes(2);
  expect(f.run).toHaveBeenCalledTimes(2);
  expect(JSON.stringify((await service.settings(f.scope)).delegation)).not.toContain('Anmeldung');
  await service.save({ ...f.scope, expectedRevision: 1, agentId: f.agent.id, delegation: { confirmed: true, revision: 1, policy: null } });
  expect((await f.preview(ask)).specialistDecision).toBeUndefined();
});

it('cancels the live specialist on the project deadline and starts no manager or retry', async () => {
  vi.useFakeTimers();
  const f = fixture();
  await f.enable();
  await delegate(f, { seconds: 15 });
  store.saveAgent({ ...f.agent, id: undefined, role: 'review', name: 'Specialist' });
  f.review.mockImplementationOnce((_agent, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error(errors.cancelled)), { once: true });
  }));
  const ask = 'Wer braucht Zugriff?';
  const preview = await f.preview(ask);
  const outcome = expect(service.start({ ...f.scope, confirmed: true, question: ask, approval: preview.approval,
    specialistDecision: preview.specialistDecision })).rejects.toThrow(errors.timeout);
  await vi.advanceTimersByTimeAsync(15_001);
  await outcome;
  expect((await service.settings(f.scope)).delegation?.recent[0]?.status).toBe('stopped');
  expect(f.run).not.toHaveBeenCalled();
  expect(f.review).toHaveBeenCalledTimes(1);
});

it('keeps named cards in the byte-bounded preview and resolves citations against the reordered board', async () => {
  const f = fixture();
  await f.enable();
  const base = f.board.cards[0]!;
  f.board.cards = Array.from({ length: 200 }, () => ({ ...base, title: '設計'.repeat(70), id: randomUUID() }));
  const last = f.board.cards.at(-1)!;
  last.title = 'Rechnungsexport';
  const ask = 'Wie läuft der Rechnungsexport?';
  const preview = await f.preview(ask);
  expect(preview.truncated).toBe(true);
  expect(preview.cards[0]!.title).toBe(last.title);
  f.run.mockResolvedValueOnce({ answer: 'Eine Planung ist sichtbar.', references: [1], proposals: [] });
  const result = await service.start({ ...f.scope, question: ask, confirmed: true, approval: preview.approval });
  expect(result.references).toEqual([last.id]);
  expect(f.run.mock.calls[0]![0].partial).toBe(true);
});

async function runQuestion() {
  const f = fixture();
  await f.enable();
  const card = f.board.cards[0]!;
  const event = { projectId: f.scope.projectId, cardId: card.id, cardTitle: card.title, runId: randomUUID(), sequence: 10,
    actorId: f.scope.memberId, actorName: 'Owner Example', occurredAt: stamp, kind: 'succeeded' as const };
  const page = { events: [event], hasMore: false, observedAt: stamp };
  const remote = Object.assign(f.remote, { cardRunEvents: vi.fn<TeamRemoteClient['cardRunEvents']>().mockResolvedValue(page) });
  const request = { ...f.scope, runId: event.runId, focus: { cardId: card.id, revision: card.revision },
    question: 'Warum '.repeat(99) + 'jetzt?' };
  const reply = { answer: 'Die genaue Ursache ist offen.', references: [1], proposals: [] };
  f.run.mockResolvedValue(reply);
  return { ...f, remote, card, event, page, request, reply };
}

it('projects only the authenticated report for the chosen UUID, even with a later failure and linked peer', async () => {
  const f = await runQuestion();
  f.board.recentMemberRuns = [{ cardId: f.card.id, actorId: f.scope.memberId, actorName: 'Owner Example',
    updatedAt: f.board.observedAt, state: 'failed', runId: randomUUID(), exitCode: 1 }];
  f.overview.groups = [{ cardIds: f.board.cards.map(card => card.id) } as TeamManagerCoordinationOverview['groups'][number]];
  const preview = await service.preview(f.request);
  expect(preview.runId).toBe(f.event.runId);
  expect(preview.question).toHaveLength(600);
  expect(preview.cards).toHaveLength(1);
  expect(preview.cards[0]?.activity).toBe('Erfolg gemeldet · 2026-01-01 10:00:00 UTC');
  expect(preview.focusSources).toEqual([f.request.focus]);
  expect(preview.specialists).toBeUndefined();
  const reply = await service.start({ ...f.request, approval: preview.approval, confirmed: true });
  expect(reply).toMatchObject({ runId: f.event.runId, references: [f.card.id], proposals: [] });
  expect(f.remote.cardRunEvents).toHaveBeenCalledTimes(3);
  for (const [read] of f.remote.cardRunEvents.mock.calls) expect(read).toEqual({ workspaceId: f.scope.workspaceId,
    projectId: f.scope.projectId, expectedMemberId: f.scope.memberId, cardId: f.card.id, runId: f.event.runId });
  const input = f.run.mock.calls[0]![0];
  expect(input).toMatchObject({ cards: preview.cards, question: f.request.question, runOnly: true });
  for (const hidden of [f.event.runId, f.card.id, f.event.actorName, f.board.cards[1]!.title, 'Fehler gemeldet'])
    expect(JSON.stringify(input)).not.toContain(hidden);
  expect(f.review).not.toHaveBeenCalled();
});

it.each(['projectId', 'cardId', 'runId', 'empty', 'changed', 'swapped', 'removed', 'active'] as const)(
  'never replaces missing or changed run evidence with the current card (%s)', async mode => {
    const f = await runQuestion();
    const { approval } = await service.preview(f.request);
    const command: StartDeviceManager = { ...f.request, approval, confirmed: true };
    if (mode === 'empty') f.remote.cardRunEvents.mockResolvedValue({ ...f.page, events: [] });
    else if (mode === 'changed') f.event.sequence++;
    else if (mode === 'swapped') command.runId = f.event.runId = randomUUID();
    else if (mode === 'removed') delete command.runId;
    else if (mode === 'active') f.card.memberRun = { runId: randomUUID(), actorId: f.scope.memberId,
      actorName: f.event.actorName, updatedAt: stamp, state: 'running', stopRequestedAt: null };
    else f.event[mode] = randomUUID();
    await expect(service.start(command)).rejects.toThrow(errors.changed);
    expect(f.run).not.toHaveBeenCalled();
  });

it('rejects invalid run scopes and discards a reply when the event changes during inference', async () => {
  const f = await runQuestion();
  await expect(service.preview({ ...f.request, runId: 'not-an-id' })).rejects.toThrow(errors.input);
  await expect(service.preview({ ...f.request, focus: undefined })).rejects.toThrow(errors.input);
  expect(f.remote.cardRunEvents).not.toHaveBeenCalled();
  const { approval } = await service.preview(f.request);
  f.run.mockImplementationOnce(async () => { f.event.sequence++; return f.reply; });
  await expect(service.start({ ...f.request, approval, confirmed: true })).rejects.toThrow(errors.changed);
  expect(f.run).toHaveBeenCalledTimes(1);
});

it('does not turn a private run explanation into an editable task', async () => {
  const f = await runQuestion();
  const { approval } = await service.preview(f.request);
  f.run.mockResolvedValue({ ...f.reply, draft: { kind: 'before', target: 1, text: 'Uhrzeit abgleichen' } });
  await expect(service.start({ ...f.request, approval, confirmed: true })).rejects.toThrow(errors.invalidAnswer);
});

it('binds a later move to review to the same reported success without inferring an integration', async () => {
  const f = await runQuestion();
  const { approval } = await service.preview(f.request);
  f.remote.cardRunEvents.mockResolvedValue({ ...f.page, events: [{ ...f.event, reviewMove: {
    movedAt: stamp, committedRevision: 7, afterGroupCheck: true,
  } }] });
  await expect(service.start({ ...f.request, approval, confirmed: true })).rejects.toThrow(errors.changed);
  expect(f.run).not.toHaveBeenCalled();
  const updated = await service.preview(f.request);
  expect(updated.cards[0]?.activity).toBe('Erfolg gemeldet · 2026-01-01 10:00:00 UTC · Nach gemeinsamer Prüfung in Review');
});

it('shows the due date and last reported failure for a focused source before consent, then invalidates changes', async () => {
  const f = fixture();
  await f.enable();
  const target = f.board.cards[1]!;
  target.plannedDueDate = '2026-03-16';
  f.board.recentMemberRuns = [{ cardId: target.id, actorId: f.scope.memberId, actorName: 'Owner Example',
    updatedAt: f.board.observedAt, state: 'failed', runId: randomUUID(), exitCode: 1 }];
  const request = { ...f.scope, question: 'Welcher Beleg fehlt vor einem neuen Versuch?',
    focus: { cardId: target.id, revision: target.revision } };
  const preview = await service.preview(request);
  expect(preview.cards[0]?.activity).toContain('Termin 2026-03-16');
  expect(preview.cards[0]?.activity).toContain('Fehler gemeldet');
  expect(JSON.stringify(preview.cards)).not.toContain(f.board.recentMemberRuns[0]!.runId);
  target.plannedDueDate = '2026-03-18';
  await expect(service.start({ ...request, approval: preview.approval, confirmed: true })).rejects.toThrow(errors.changed);
  expect(f.run).not.toHaveBeenCalled();
});

it('names every planned day, so that a question about overdue cards needs no selected card', async () => {
  const f = fixture();
  await f.enable();
  f.board.cards[1]!.plannedDueDate = '2026-03-16';
  const { cards } = await service.preview({ ...f.scope, question: 'Welche Karten sind überfällig?' });
  expect(cards.map(card => card.activity.includes('Termin'))).toEqual(cards.map((_, index) => index === 1));
  expect(cards[1]!.activity).toContain('Termin 2026-03-16');
});

it('resolves an editable suggestion to the confirmed source revision without sharing planning text or accepting identity leakage', async () => {
  const f = fixture();
  await f.enable();
  const text = 'Vor der Zeitmessung eine Prüfung der Uhrzeit einplanen';
  const suggestion = { kind: 'before' as const, target: 2, text: 'Uhrzeit abgleichen' };
  f.run.mockResolvedValueOnce({ ...result, references: [2], proposals: [], draft: suggestion });
  const preview = await f.preview(text);
  const response = await service.start({ ...f.scope, question: text, approval: preview.approval, confirmed: true });
  expect(response.draft).toEqual({ kind: 'before', cardId: f.board.cards[1]!.id,
    revision: f.board.cards[1]!.revision, text: suggestion.text });
  expect(response.targetChoices).toBeUndefined();
  expect(f.run).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(f.run.mock.calls[0]![0].cards)).not.toContain('Private draft');
  f.run.mockResolvedValueOnce({ ...result, draft: { ...suggestion, text: 'Stand von Alice Example' } });
  await expect(service.start(await f.approval())).rejects.toThrow(errors.invalidAnswer);
});

it('keeps a private draft unbound when the manager cites several cards, in board order rather than model order', async () => {
  const f = fixture();
  await f.enable();
  const draft = { kind: 'before' as const, text: 'Restenergie berechnen' };
  f.run.mockResolvedValueOnce({ ...result, draft: { ...draft, target: 2 } });
  const response = await service.start(await f.approval());
  expect(response.references).toEqual([f.board.cards[1]!.id, f.board.cards[0]!.id]);
  expect(response.draft).toStrictEqual(draft);
  expect(response.targetChoices).toEqual(f.board.cards.map(({ id, revision }) => ({ cardId: id, revision })));
});

it.each([
  ['masked', 'HUD Alice Example', 'HUD Owner Example'],
  ['normalized', 'ＨＵＤ  Energie', 'hud energie'],
])('requires a choice for %s duplicates even if only one card was cited, without adding citations', async (_, first, second) => {
  const f = fixture();
  await f.enable();
  f.board.cards[0]!.title = first;
  f.board.cards[1]!.title = second;
  const draft = { kind: 'supplement' as const, text: 'Gamepad beachten' };
  f.run.mockResolvedValueOnce({ answer, references: [2], proposals: [], draft: { ...draft, target: 2 } });
  const response = await service.start(await f.approval());
  expect(response.references).toEqual([f.board.cards[1]!.id]);
  expect(response.draft).toStrictEqual(draft);
  expect(response.targetChoices).toEqual(f.board.cards.map(({ id, revision }) => ({ cardId: id, revision })));
  expect(JSON.stringify(response)).not.toContain('Example');
  expect(JSON.stringify(f.run.mock.calls[0]![0].cards)).not.toContain('Example');
});

it('requires a choice on an incomplete board unless the user already selected a specific card revision', async () => {
  const f = fixture();
  await f.enable();
  f.board.truncated = true;
  const focus = { cardId: f.board.cards[1]!.id, revision: f.board.cards[1]!.revision };
  const draft = { kind: 'before' as const, text: 'Uhr prüfen' };
  f.run.mockResolvedValueOnce({ answer, references: [2], proposals: [], draft: { ...draft, target: 2 } });
  const partial = await service.start(await f.approval());
  expect(partial.draft).toStrictEqual(draft);
  expect(partial.targetChoices).toEqual([focus]);
  const request = { ...f.scope, question, focus };
  const preview = await service.preview(request);
  expect(preview.truncated).toBe(true);
  f.run.mockResolvedValueOnce({ answer, references: [1], proposals: [], draft: { ...draft, target: 1 } });
  const explicit = await service.start({ ...request, confirmed: true, approval: preview.approval });
  expect(explicit.draft).toStrictEqual({ ...draft, ...focus });
  expect(explicit.targetChoices).toBeUndefined();
});

it('uses only the explicitly selected one-card specialists, binds the blocker and returns attributed source links', async () => {
  const { enable, scope, board, agent, run, review, preview } = fixture();
  await enable();
  const design = store.saveAgent({ ...agent, id: undefined, role: 'design', name: 'Design review' });
  const security = store.saveAgent({ ...agent, id: undefined, kind: 'claude', command: 'claude', role: 'review', name: 'Security review' });
  const [a, b] = board.cards;
  a!.title = 'Anmeldung für Alice Example';
  b!.labels = ['Design', 'Private label'];
  b!.runGate = { cardId: b!.id, canStart: false, dependencies: [{
    prerequisiteCardId: a!.id, status: 'blocked', source: 'manual', runId: null, detail: 'Private detail',
  }] };
  const offer = await preview();
  expect(offer.specialists).toMatchObject([
    { cardId: b!.id, number: 2, reviewer: { name: design.name, managerProfile: false }, assignee: 'Alice Example',
      task: { role: 'design', trigger: 'label', blocker: 'prerequisite' }, prerequisiteId: a!.id },
    { cardId: a!.id, number: 1, reviewer: { name: security.name, managerProfile: false },
      task: { role: 'disclosure', trigger: 'title', blocker: 'planning' } },
  ]);
  expect(review).not.toHaveBeenCalled();
  const input = { ...scope, question, confirmed: true as const, approval: offer.approval,
    specialistApprovals: offer.specialists!.map(item => item.approval) };
  const response = await service.start(input);
  expect(review).toHaveBeenCalledTimes(2);
  expect(review.mock.calls.map(([agent, , task]) => [agent.id, task])).toEqual([
    [design.id, { role: 'design', title: 'Sitzungsdauer', activity: 'Kein aktiver Lauf gemeldet', trigger: 'label', blocker: 'prerequisite' }],
    [security.id, { role: 'disclosure', title: 'Anmeldung für […]', activity: 'Kein aktiver Lauf gemeldet', trigger: 'title', blocker: 'planning' }],
  ]);
  expect(review.mock.invocationCallOrder[1]).toBeLessThan(run.mock.invocationCallOrder[0]!);
  const notes = run.mock.calls[0]![0].advice;
  expect(notes).toMatchObject([{ number: 2, role: 'design', blocker: 'prerequisite' }, { number: 1, role: 'disclosure' }]);
  for (const hidden of [a!.id, b!.id, 'Private', 'review', 'Alice Example']) expect(JSON.stringify(notes)).not.toContain(hidden);
  expect(response).toMatchObject({ attempts: 3, specialists: [
    { cardId: b!.id, question: notes![0]!.question }, { cardId: a!.id, question: notes![1]!.question },
  ] });
  expect(JSON.stringify(response)).not.toContain(input.specialistApprovals[0]);
  await expect(service.start(input)).rejects.toThrow(errors.changed);
});

it('binds distinct usage to the private replies only, keeping missing reports unknown and proposals clean', async () => {
  const f = fixture();
  f.board.cards[1]!.title = 'Design der Anzeige';
  await f.enable();
  const preview = await f.preview();
  const design = { inputTokens: 730, cachedInputTokens: 60, outputTokens: 27 };
  const manager = { inputTokens: 841, cachedInputTokens: null, outputTokens: 33 };
  f.review.mockImplementation(async (_agent, _signal, task, onUsage) => {
    if (task.role === 'design') onUsage?.(design);
    return { role: task.role, observation: 'Die Ansicht ist offen.', question: 'Welche Daten sind sichtbar?' };
  });
  f.run.mockImplementation(async (_input, onUsage) => {
    onUsage?.(manager);
    return result;
  });
  const response = await service.start({ ...f.scope, question, confirmed: true, approval: preview.approval,
    specialistApprovals: preview.specialists!.map(offer => offer.approval) });
  expect(response.managerTokens).toEqual(manager);
  expect(response.specialists?.map(item => [item.task.role, item.tokens])).toEqual([['design', design], ['disclosure', undefined]]);
  expect(response.attempts).toBe(3);
  expect(response.proposals).toHaveLength(1);
  expect(JSON.stringify([f.run.mock.calls[0]![0], response.proposals, await service.settings(f.scope)]))
    .not.toMatch(/inputTokens|outputTokens|managerTokens/);
});

it('delegates for this question only, rejects mixed grants and requires manager input to cite the reviewed card', async () => {
  const f = fixture();
  await f.enable();
  await delegate(f);
  const designer = store.saveAgent({ ...f.agent, id: undefined, role: 'design', name: 'Design' });
  store.saveAgent({ ...f.agent, id: undefined, role: 'review', name: 'Security' });
  f.board.cards[0]!.title = 'Anmeldung';
  f.board.cards[1]!.title = 'Shop';
  const ask = 'Wie lässt sich die Tastaturbedienung im Shop prüfen?';
  const offer = await f.preview(ask);
  expect(offer.specialistDecision).toBeTruthy();
  expect(offer.specialists).toMatchObject([
    { automaticReason: 'named', number: 2, task: { trigger: 'question', focus: 'keyboard' } },
  ]);
  const input = { ...f.scope, question: ask, confirmed: true as const, approval: offer.approval,
    specialistDecision: offer.specialistDecision };
  await expect(service.start({ ...input, specialistDecision: 'forged' })).rejects.toThrow(errors.input);
  await expect(service.start({ ...input, specialistApprovals: [offer.specialists![0]!.approval] })).rejects.toThrow(errors.input);
  expect(f.review).not.toHaveBeenCalled();
  await expect(service.start(input)).resolves.toMatchObject({ attempts: 2,
    specialists: [{ cardId: f.board.cards[1]!.id, reviewer: { name: designer.name } }] });
  expect(f.review).toHaveBeenCalledTimes(1);
  expect(f.review.mock.calls[0]![0].id).toBe(designer.id);
  expect(f.run.mock.calls[0]![0].advice).toMatchObject([{ role: 'design', number: 2 }]);
  const next = await f.preview(ask);
  await expect(service.start({ ...input, approval: next.approval })).rejects.toThrow(errors.input);
  f.run.mockResolvedValueOnce({ ...result, references: [1] });
  await expect(service.start({ ...input, approval: next.approval,
    specialistDecision: next.specialistDecision })).rejects.toThrow(errors.invalidAnswer);
});

it('restricts a direct visual question to the named card and scopes duplicate charges to a specific review question', async () => {
  const f = await designerFixture();
  store.saveAgent({ ...f.agent, id: undefined, role: 'review', name: 'Sicherheit' });
  const visual = await f.preview('Wie stellen wir sicher, dass der Kontrast bei der Anmeldung ausreicht?');
  expect(visual.specialists).toMatchObject([{ number: 1, task: { role: 'design', focus: 'legibility' } }]);
  const payment = await f.preview('Im Shop können Spieler mehrfach gleichzeitig bezahlen. Was fehlt?');
  expect(payment.specialists).toMatchObject([{ number: 2, task: { role: 'disclosure', focus: 'duplicatePayment' } }]);
  expect(payment.specialistDecision).toBeUndefined();
  expect(teamSpecialistPrompt(payment.specialists![0]!.task)).toContain('höchstens eine Abbuchung');
  expect(f.review).not.toHaveBeenCalled();
});

it('limits automatic routing to an unambiguous active source, explicit subject and distinct local profile', async () => {
  const f = fixture();
  await f.enable();
  await delegate(f);
  const ask = 'Wer braucht Zugriff?';
  expect((await f.preview(ask)).specialistDecision).toBeUndefined();
  store.saveAgent({ ...f.agent, id: undefined, role: 'review', name: 'Security' });
  expect((await f.preview('Wann ist die Anmeldung fertig?')).specialistDecision).toBeUndefined();
  expect((await f.preview('Wie weit ist der Datenschutz bei der Anmeldung?')).specialistDecision).toBeUndefined();
  expect((await f.preview('Welche Risiken sind offen?')).specialistDecision).toBeUndefined();
  expect((await f.preview(ask)).specialists).toMatchObject([{ automaticReason: 'unique', task: { focus: 'access' } }]);
  f.board.cards[0]!.coordination = { id: randomUUID(), openQuestions: 1 };
  expect((await f.preview('Welche Risiken sind offen?')).specialists).toMatchObject([{ automaticReason: 'blocked' }]);
  f.board.cards[1]!.labels = ['Security'];
  expect((await f.preview(ask)).specialistDecision).toBeUndefined();
  f.board.cards[1]!.completedAt = stamp;
  expect((await f.preview(ask)).specialistDecision).toBeTruthy();
  f.board.truncated = true;
  expect((await f.preview(ask)).specialistDecision).toBeUndefined();
  expect(f.run).not.toHaveBeenCalled();
  expect(f.review).not.toHaveBeenCalled();
});

it('narrows a topic to the current card and its recorded dependencies, with no arbitrary chat or agent text', async () => {
  const f = fixture();
  await f.enable();
  await delegate(f);
  const [first, second] = f.board.cards;
  const reviewer = store.saveAgent({ ...f.agent, id: undefined, role: 'review', name: 'Review' });
  second!.title = 'Shop';
  const focus = { cardId: second!.id, revision: second!.revision };
  const question = 'Wer braucht Zugriff?';
  const input = { ...f.scope, question, focus };
  const alone = await service.preview(input);
  expect(alone.cards.map(card => card.title)).toEqual(['Shop']);
  expect(alone.specialists).toMatchObject([{ automaticReason: 'topic', reviewer: { name: reviewer.name, profileRole: 'review' } }]);
  await expect(service.start({ ...f.scope, question, confirmed: true, approval: alone.approval })).rejects.toThrow(errors.changed);
  await expect(service.preview({ ...input, focus: { ...focus, revision: focus.revision + 1 } })).rejects.toThrow(errors.changed);
  const unrelated = { ...first!, title: 'Unrelated', id: randomUUID() };
  f.board.cards.push(unrelated);
  second!.runGate = { cardId: second!.id, canStart: false, dependencies: [
    { prerequisiteCardId: first!.id, status: 'blocked', source: 'manual', runId: null, detail: 'Private text' },
  ] };
  const scoped = await service.preview(input);
  expect(scoped.cards.map(card => card.title)).toEqual(['Shop', 'Anmeldung']);
  expect(scoped.focusSources).toEqual([focus, { cardId: first!.id, revision: first!.revision }]);
  unrelated.revision++;
  expect(scoped.cards[0]!.activity).toContain('Vorgänger nicht bereit');
  const response = await service.start({ ...input, confirmed: true, approval: scoped.approval, specialistDecision: scoped.specialistDecision });
  expect(f.run.mock.calls[0]![0].focused).toBe(true);
  expect(JSON.stringify(f.run.mock.calls[0]![0])).not.toMatch(/Private text|Unrelated|Private draft/);
  expect(response.specialists![0]).toMatchObject({ cardId: second!.id, cardRevision: focus.revision,
    prerequisiteId: first!.id, requestId: expect.any(String), finishedAt: expect.any(String) });
  expect(response.references).toEqual([first!.id, second!.id]);
  expect(f.remote.board).toHaveBeenLastCalledWith({ cards: 'all', workspaceId: f.scope.workspaceId, projectId: f.scope.projectId,
    expectedMemberId: f.scope.memberId, focusCardId: focus.cardId });
});

it('does not call an offered role by default or on missing, stale or duplicated approval', async () => {
  const { enable, scope, preview, run, review, board, agent } = fixture();
  await enable();
  store.saveAgent({ ...agent, id: undefined, role: 'review', name: 'Unsafe', args: ['--extra'] });
  const offer = await preview();
  expect(offer.specialists).toMatchObject([{ reviewer: { managerProfile: true } }]);
  const prior = offer.specialists![0]!.approval;
  const fresh = await preview();
  const base = { ...scope, question, confirmed: true as const, approval: fresh.approval };
  for (const tokens of [[prior], [prior, prior], ['forged']]) {
    await expect(service.start({ ...base, specialistApprovals: tokens })).rejects.toThrow(errors.input);
  }
  await service.start(base);
  expect(review).not.toHaveBeenCalled();
  expect(run.mock.calls[0]![0]).not.toHaveProperty('advice');
  board.cards[0]!.completedAt = stamp;
  expect((await preview()).specialists).toBeUndefined();
});

it('checks remaining budget before each specialist and only counts actual attempts', async () => {
  const f = fixture();
  await f.enable();
  for (let i = 0; i < 4; i++) await service.start(await f.approval());
  const offer = await f.preview();
  await expect(service.start({ ...f.scope, question, approval: offer.approval, confirmed: true,
    specialistApprovals: [offer.specialists![0]!.approval] })).rejects.toThrow(errors.limit);
  expect(f.review).not.toHaveBeenCalled();
  expect(f.run).toHaveBeenCalledTimes(4);
  expect(await service.settings(f.scope)).toMatchObject({ attempts: 4 });
});

it.each(['stop', 'pause', 'change', 'profile', 'unsafe', 'role', 'revoked'] as const)(
  'discards a specialist answer after %s and prevents further calls', async mode => {
    const f = fixture();
    await f.enable();
    const profile = store.saveAgent({ ...f.agent, id: undefined, role: 'design', name: 'Design' });
    f.board.cards[1]!.title = 'Layout';
    const offer = await f.preview();
    f.review.mockImplementationOnce(async (_agent, _signal, task) => {
      if (mode === 'stop') service.stop(f.scope);
      if (mode === 'pause') f.board.projectPauseState = 'paused';
      if (mode === 'change') f.board.cards[1]!.labels = ['Design'];
      if (mode === 'profile') service.cancelReviewer(profile.id);
      if (mode === 'revoked') f.workspace.projects[0]!.canStartAgent = false;
      return { role: mode === 'role' ? 'disclosure' : task.role,
        observation: mode === 'unsafe' ? 'Die Person ist Alice Example.' : 'Die Zuordnung ist offen.',
        question: 'Welche Sicht ist die richtige?' };
    });
    const error = mode === 'stop' ? errors.cancelled : mode === 'pause' || mode === 'revoked' ? errors.denied
      : mode === 'profile' || mode === 'change' ? errors.changed : errors.invalidAnswer;
    await expect(service.start({ ...f.scope, question, approval: offer.approval, confirmed: true,
      specialistApprovals: offer.specialists!.map(item => item.approval) })).rejects.toThrow(error);
    expect(f.review).toHaveBeenCalledTimes(1);
    expect(f.run).not.toHaveBeenCalled();
    expect(store.db.prepare('SELECT count(*) FROM device_manager_attempts').pluck().get()).toBe(1);
  });

it('offers only the safe profiles on a fresh device without projects and requires an explicit revision-bound selection', async () => {
  const { scope, agent, enable, preview, run } = fixture();
  const custom = store.saveAgent({ ...agent, id: undefined, name: 'Extra options', args: ['--extra'] });
  const loose = store.saveAgent({ ...agent, id: undefined, kind: 'claude', command: 'claude', name: 'Own options', args: ['--extra'] });
  const disabled = store.saveAgent({ ...agent, id: undefined, name: 'Off', enabled: false });
  const initial = store.agents();
  expect(store.db.prepare('SELECT count(*) FROM projects').pluck().get()).toBe(0);
  expect(await service.settings(scope)).toEqual({ ...scope, agentId: null, revision: 0, attempts: 0, limit: 5,
    profiles: [{ id: initial.find(a => a.kind === 'claude')!.id, name: 'Claude Code', kind: 'claude', model: null, efforts: ['low', 'medium', 'high', 'xhigh'] },
      { id: agent.id, name: 'Codex CLI', kind: 'codex', model: null }] });
  await expect(preview()).rejects.toThrow(errors.profile);
  for (const id of [custom.id, loose.id, disabled.id, initial.find(a => a.kind === 'gemini')!.id]) {
    await expect(service.save({ ...scope, agentId: id, expectedRevision: 0 })).rejects.toThrow(errors.profile);
  }
  await expect(enable()).resolves.toMatchObject({ agentId: agent.id, revision: 1 });
  await expect(enable()).rejects.toThrow(errors.changed);
  const { approval } = await preview();
  await service.save({ ...scope, agentId: null, expectedRevision: 1 });
  await expect(service.start({ ...scope, question, approval, confirmed: true })).rejects.toThrow(errors.changed);
  await expect(preview()).rejects.toThrow(errors.profile);
  expect(store.agents()).toEqual(initial);
  expect(run).not.toHaveBeenCalled();
});

it('sends only the confirmed preview, maps references and returns fixed revision-bound suggestions without writing to the team', async () => {
  const { scope, remote, board, run, enable, preview } = fixture();
  await enable();
  board.cards[0]!.title = 'Anmeldung für Alice Example in Example Project';
  board.cards[1]!.title = 'Sitzungsdauer in Example Workspace';
  board.columns[0]!.name = 'Planung Owner Example';
  const offer = await preview();
  expect(offer.cards).toEqual([
    { number: 1, title: 'Anmeldung für […] in […]', column: 'Planung […]', activity: 'Kein aktiver Lauf gemeldet', linked: false },
    { number: 2, title: 'Sitzungsdauer in […]', column: 'Planung […]', activity: 'Kein aktiver Lauf gemeldet', linked: false },
  ]);
  expect(offer.bytes).toBe(Buffer.byteLength(JSON.stringify({ question, cards: offer.cards })));
  expect(offer.truncated).toBe(false);
  const input = { ...scope, question, confirmed: true as const, approval: offer.approval };
  await expect(service.start({ ...input, confirmed: false } as unknown as StartDeviceManager)).rejects.toThrow(errors.input);
  const forged = { ...input, cards: [], agentId: randomUUID() };
  await expect(service.start(forged)).rejects.toThrow(errors.input);
  await expect(service.start({ ...input, approval: 'forged' })).rejects.toThrow(errors.changed);
  await expect(service.start({ ...input, projectId: randomUUID() })).rejects.toThrow(errors.changed);
  expect(run).not.toHaveBeenCalled();
  const inputResult = await service.start(input);
  const [a, b] = board.cards.map(c => c.id);
  expect(inputResult).toEqual({ ...scope, answer, attempts: 1, limit: 5, references: [b, a],
    targetChoices: [{ cardId: a, revision: 4 }, { cardId: b, revision: 5 }], proposals: [{
    cardIds: [a, b], expectedCards: { [a!]: 4, [b!]: 5 }, source: 'manager',
    reason: 'Die Karten könnten dieselbe Schnittstelle verwenden.', agreement: expect.stringContaining('Stimmt die Eingaben'),
  }] });
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0]![0]).toEqual({ question, cards: offer.cards, agent: store.agent(offer.agentId!), signal: expect.any(AbortSignal) });
  for (const read of Object.values(remote)) expect(read).toHaveBeenCalledTimes(4);
  expect(remote.board).toHaveBeenLastCalledWith({ cards: 'all', workspaceId: scope.workspaceId, projectId: scope.projectId });
  expect(store.db.prepare('SELECT count(*) FROM cards').pluck().get()).toBe(0);
  expect(store.db.prepare('SELECT count(*) FROM team_coordination_groups').pluck().get()).toBe(0);
  await expect(service.start(input)).rejects.toThrow(errors.changed);
});

it('answers beside a card with a withheld title but never proposes a coordination for it', async () => {
  const { scope, board, run, enable, approval } = fixture();
  await enable();
  board.cards[0]!.title = 'Profil account@example.invalid';
  // The default answer of this fixture relates cards 1 and 2.
  const response = await service.start(await approval());
  expect(run.mock.calls[0]![0].cards.map(card => card.title)).toEqual(['[Titel zurückgehalten]', 'Sitzungsdauer']);
  expect(response).toMatchObject({ ...scope, answer, proposals: [] });
});

it('leaves private questions out of the allowance for the project manager', async () => {
  const f = fixture();
  await f.enable();
  const response = await service.start(await f.approval());
  const workspace = store.db.prepare('SELECT workspace FROM device_manager_attempts').pluck().get();
  for (let i = 0; i < 9; i++) store.db.prepare('INSERT INTO device_manager_attempts VALUES (?, ?, ?)').run('chat:' + randomUUID(), workspace, Date.now());
  expect(await service.settings(f.scope)).toMatchObject({ attempts: response.attempts, limit: 5 });
  await expect(service.start(await f.approval())).resolves.toMatchObject({ attempts: 2 });
});

it('retains the selection per cloud member and the rolling workspace budget across restarts without persisting prompts or approvals', async () => {
  directory = mkdtempSync(join(tmpdir(), 'device-manager-'));
  const file = join(directory, 'synthetic.db');
  const scope = identity();
  const first = fixture(scope, file);
  await first.enable();
  await service.start(await first.approval());
  const stale = await first.approval();
  service.dispose();
  store.close();
  const second = fixture({ ...scope, projectId: randomUUID() }, file);
  await expect(service.settings(second.scope)).resolves.toMatchObject({ agentId: first.agent.id, attempts: 1 });
  await expect(service.start(stale)).rejects.toThrow(errors.changed);
  service.dispose();
  store.close();
  const third = fixture({ ...scope, memberId: randomUUID() }, file);
  await expect(service.settings(third.scope)).resolves.toMatchObject({ agentId: null, revision: 0, attempts: 1 });
  const persisted = JSON.stringify(['device_manager_profiles', 'device_manager_attempts'].map(table =>
    store.db.prepare('SELECT * FROM ' + table).all()));
  for (const value of [...Object.values(scope), first.connection.credential, stale.approval, question, answer, 'Anmeldung'])
    expect(persisted).not.toContain(value);
});

const denials: Array<[string, (f: Fixture) => void]> = [
  ['different coordinator', f => { f.connection.coordinatorUrl = origin + '.invalid/cloud'; }],
  ['different saved account', f => { f.connection.memberId = randomUUID(); }],
  ['saved admin role', f => { f.connection.role = 'admin'; }],
  ['different authenticated member', f => { f.workspace.member.id = randomUUID(); }],
  ['revoked membership', f => { f.workspace.member.revokedAt = stamp; }],
  ['lost ownership', f => { f.workspace.member.role = 'admin'; }],
  ['lost project access', f => { f.workspace.projects = []; }],
  ['no plan approval', f => { f.workspace.projects[0]!.canAcceptPlan = false; }],
  ['no agent permission', f => { f.workspace.projects[0]!.canStartAgent = false; }],
  ['missing roster entry', f => { f.roster.shift(); }],
  ['read only access', f => { f.roster[0]!.projectAccess = 'read'; }],
  ['no management permission', f => { f.overview.canManage = false; }],
  ['another project', f => { f.overview.projectId = randomUUID(); }],
  ['another board', f => { f.board.projectName = 'Unrelated project'; }],
  ['available server manager', f => { f.overview.canAnalyze = true; }],
  ['server executor', f => { f.manager.repliesSupported = true; }],
  ['unknown server capability', f => { delete f.manager.repliesSupported; }],
  ['requested pause', f => { f.board.projectPauseState = 'requested'; }],
  ['paused project', f => { f.board.projectPauseState = 'paused'; }],
];
it.each(denials)('denies a previously confirmed start on %s', async (_label, change) => {
  const f = fixture();
  await f.enable();
  const input = await f.approval();
  change(f);
  await expect(service.start(input)).rejects.toThrow(errors.denied);
  expect(f.run).not.toHaveBeenCalled();
  expect(store.db.prepare('SELECT count(*) FROM device_manager_attempts').pluck().get()).toBe(0);
});

it('requires a configured Windows cloud instance and the current connection before requesting any team data', async () => {
  const f = fixture();
  for (const [platform, configured] of [['linux', origin], ['win32', null], ['win32', 'http://synthetic.example']] as const) {
    const unavailable = new DeviceManagerService(store, f.connections, f.remote, configured, f.run, platform);
    await expect(unavailable.settings(f.scope)).rejects.toThrow(errors.denied);
  }
  f.connections.get.mockResolvedValueOnce(null);
  await expect(service.settings(f.scope)).rejects.toThrow(errors.denied);
  expect(f.remote.workspace).not.toHaveBeenCalled();
  expect(f.run).not.toHaveBeenCalled();
});

it('blocks content that is private, ambiguous or incomplete before the model sees any data', async () => {
  const { enable, preview, scope, board, run } = fixture();
  await enable();
  for (const text of ['', 'Wort '.repeat(121).trim(), 'Welche Karte von Alice Example?', 'Plan für Example Workspace?',
    'Bezug zu Example Project?', 'Link https://synthetic.example', 'Mail an member@example.invalid', 'Zugang ' + randomUUID()]) {
    await expect(preview(text)).rejects.toThrow(errors.input);
  }
  for (const title of ['[Sensitive title hidden]', 'Private Datei /synthetic/local/folder', 'Profil account@example.invalid',
    'Sitzung ' + randomUUID(), 'Key ' + 'x'.repeat(43), 'Zeilen\numbruch', 'A'.repeat(5) + '\u202e',
    'Ä'.repeat(150) + ' ' + randomUUID()]) {
    board.cards[0]!.title = title;
    // One such title stays here. The other cards still get an answer, and the selection says that it is incomplete.
    const kept = await preview();
    expect(kept.cards.map(card => card.title)).toEqual(['[Titel zurückgehalten]', 'Sitzungsdauer']);
    expect(kept.truncated).toBe(true);
    expect(JSON.stringify(kept)).not.toContain(title);
    await expect(service.preview({ ...scope, question, focus: { cardId: board.cards[0]!.id, revision: board.cards[0]!.revision } })).rejects.toThrow(errors.input);
  }
  board.cards[0]!.title = 'Anmeldung';
  board.cards[0]!.id = board.cards[1]!.id;
  await expect(preview()).rejects.toThrow(errors.changed);
  board.cards = [];
  board.truncated = true;
  await expect(preview()).rejects.toThrow(errors.empty);
  expect(run).not.toHaveBeenCalled();
});

it('allows a private planning question without inventing cards and invalidates it when the first card arrives', async () => {
  const { enable, preview, scope, board, run } = fixture();
  await enable();
  const original = board.cards;
  board.cards = [];
  const question = 'Wie plane ich eine Übersicht für mein Spiel?';
  const empty = await preview(question);
  expect(empty).toMatchObject({ question, cards: [], truncated: false });
  expect(run).not.toHaveBeenCalled();
  run.mockResolvedValueOnce({ answer: 'Die ersten Schritte betreffen die Planung.', references: [], proposals: [] });
  const result = await service.start({ ...scope, question, confirmed: true, approval: empty.approval });
  expect(result).toMatchObject({ references: [], proposals: [] });
  expect(run.mock.calls[0]![0]).toMatchObject({ question, cards: [] });
  const again = await preview(question);
  board.cards = original;
  await expect(service.start({ ...scope, question, confirmed: true, approval: again.approval })).rejects.toThrow(errors.changed);
  expect(run).toHaveBeenCalledTimes(1);
});

it('reads a board of 275 cards completely and says so when it has more than it can hand over', async () => {
  const f = fixture();
  await f.enable();
  const base = f.board.cards[0]!;
  f.board.cards = Array.from({ length: 275 }, (_, index) => ({ ...base, title: `Bahnhof ausbauen, Abschnitt ${index + 1}`, id: randomUUID() }));
  const all = await f.preview();
  expect(f.remote.board).toHaveBeenLastCalledWith(expect.objectContaining({ cards: 'all' }));
  expect(all.cards).toHaveLength(275);
  expect(all.truncated).toBe(false);
  await service.start({ ...f.scope, question, confirmed: true, approval: all.approval }).catch(() => undefined);
  expect(f.run.mock.calls[0]![0]).not.toHaveProperty('partial');
  f.board.cards.push(...Array.from({ length: 60 }, (_, index) => ({ ...base, title: `Lager ${index + 1}`, id: randomUUID() })));
  const bounded = await f.preview('Was ist mit Lager 60?');
  expect(bounded.cards).toHaveLength(300);
  expect(bounded.truncated).toBe(true);
  expect(bounded.cards[0]!.title).toBe('Lager 60');
});

it('bounds preview data by number, length and UTF-8 bytes and propagates remote truncation', async () => {
  const { enable, preview, board, overview, run } = fixture();
  await enable();
  const base = board.cards[0]!;
  overview.truncated = true;
  await expect(preview()).resolves.toMatchObject({ truncated: true });
  overview.truncated = false;
  board.truncated = true;
  await expect(preview()).resolves.toMatchObject({ truncated: true });
  board.truncated = false;
  board.cards = Array.from({ length: 200 }, () => ({ ...base, id: randomUUID() }));
  expect((await preview()).cards).toHaveLength(200);
  board.columns[0]!.name = '稿'.repeat(90);
  for (const card of board.cards) card.title = '字'.repeat(180);
  const clipped = await preview();
  expect(clipped.truncated).toBe(true);
  expect(clipped.cards.length).toBeGreaterThan(1);
  expect(clipped.cards.length).toBeLessThan(200);
  expect(clipped.cards.at(-1)).toMatchObject({ number: clipped.cards.length,
    title: '字'.repeat(159) + '…', column: '稿'.repeat(79) + '…' });
  expect(clipped.bytes).toBe(Buffer.byteLength(JSON.stringify({ question, cards: clipped.cards })));
  expect(clipped.bytes).toBeLessThanOrEqual(65_536);
  expect(run).not.toHaveBeenCalled();
});

it('uses reported progress and links, never offers a new agreement for busy, linked or finished work', async () => {
  const { enable, preview, board, approval, run } = fixture();
  await enable();
  const first = board.cards[0]!;
  first.memberRun = { state: 'reserved', actorName: 'Synthetic Runner', actorId: randomUUID(),
    runId: randomUUID(), stopRequestedAt: null, updatedAt: stamp };
  expect((await preview()).cards[0]!.activity).toBe('Lauf reserviert');
  first.memberRun.state = 'dispatching';
  expect((await preview()).cards[0]!.activity).toBe('Start angefordert');
  first.memberRun.state = 'running';
  expect((await preview()).cards[0]!.activity).toBe('Laufend gemeldet');
  for (const delta of [1, -45_001]) {
    first.memberRun.updatedAt = new Date(Date.parse(board.observedAt) + delta).toISOString();
    expect((await preview()).cards[0]!.activity).toBe('Status ungewiss');
  }
  first.memberRun.updatedAt = stamp;
  first.memberRun.stopRequestedAt = stamp;
  expect((await preview()).cards[0]!.activity).toBe('Stopp angefordert');
  await expect(service.start(await approval())).resolves.toMatchObject({ proposals: [] });
  first.memberRun = null;
  first.completedAt = stamp;
  expect((await preview()).cards[0]!.activity).toBe('Als erledigt markiert');
  await expect(service.start(await approval())).resolves.toMatchObject({ proposals: [] });
  first.completedAt = null;
  board.columns[0]!.name = 'Erledigt';
  await expect(service.start(await approval())).resolves.toMatchObject({ proposals: [] });
  first.coordination = { id: randomUUID(), openQuestions: 1 };
  expect((await preview()).cards[0]).toMatchObject({ activity: 'Offene Rückfragen in der Absprache', linked: true });
  await expect(service.start(await approval())).rejects.toThrow(errors.invalidAnswer);
  expect(run).toHaveBeenCalledTimes(4);
});

const changes: Array<[string, (f: Fixture) => void]> = [
  ['credential rotation', f => { f.connection.credential = 'y'.repeat(43); }],
  ['member revision', f => { f.roster[0]!.roleRevision++; }],
  ['a changed roster', f => { f.roster.pop(); }],
  ['remote settings', f => { f.manager.revision++; }],
  ['profile change', f => { store.saveAgent({ ...f.agent, model: 'synthetic-new' }); }],
  ['card revision', f => { f.board.cards[0]!.revision++; }],
  ['order', f => { f.board.cards.reverse(); }],
  ['assignee', f => { f.board.cards[0]!.assigneeMemberId = null; }],
  ['column', f => { f.board.columns[0]!.name = 'Entwurf'; }],
  ['new link', f => { f.board.cards[0]!.coordination = { id: randomUUID(), openQuestions: 0 }; }],
];
it.each(changes)('invalidates a pending approval on %s and charges nothing', async (_label, change) => {
  const f = fixture();
  await f.enable();
  const input = await f.approval();
  change(f);
  await expect(service.start(input)).rejects.toThrow(errors.changed);
  expect(f.run).not.toHaveBeenCalled();
  await expect(service.settings(f.scope)).resolves.toMatchObject({ attempts: 0 });
});

it('invalidates stale previews, edited questions, elapsed consent and duplicate calls', async () => {
  const { scope, approval, enable, run, preview } = fixture();
  await enable();
  vi.useFakeTimers();
  const obsolete = await approval();
  const current = await approval();
  await expect(service.start(obsolete)).rejects.toThrow(errors.changed);
  await expect(service.start({ ...current, question: 'Welche Karten sind offen?' })).rejects.toThrow(errors.changed);
  const expired = await approval();
  vi.setSystemTime(Date.now() + 600_000);
  await expect(service.start(expired)).rejects.toThrow(errors.changed);
  const stopped = await approval();
  service.stop(scope);
  await expect(service.start(stopped)).rejects.toThrow(errors.changed);
  const preparing = preview();
  service.stop(scope);
  await expect(preparing).rejects.toThrow(errors.changed);
  const input = await approval();
  const pending = service.start(input);
  await expect(service.start(input)).rejects.toThrow(errors.busy);
  await expect(preview()).rejects.toThrow(errors.busy);
  await expect(pending).resolves.toMatchObject({ attempts: 1 });
  await expect(service.start(input)).rejects.toThrow(errors.changed);
  expect(run).toHaveBeenCalledTimes(1);
});

it('requires a stable login during reads and a fresh authorization after the model returns', async () => {
  const { scope, remote, board, connection, enable, approval, run } = fixture();
  await enable();
  remote.board.mockImplementationOnce(async () => {
    connection.credential = 'z'.repeat(43);
    return structuredClone(board);
  });
  await expect(approval()).rejects.toThrow(errors.changed);
  run.mockImplementationOnce(async () => { board.cards[0]!.revision++; return result; });
  await expect(service.start(await approval())).rejects.toThrow(errors.changed);
  run.mockImplementationOnce(async () => { connection.credential = 'r'.repeat(43); return result; });
  await expect(service.start(await approval())).rejects.toThrow(errors.changed);
  run.mockImplementationOnce(async () => { board.projectPauseState = 'paused'; return result; });
  await expect(service.start(await approval())).rejects.toThrow(errors.denied);
  board.projectPauseState = 'active';
  run.mockImplementationOnce(async () => {
    remote.workspace.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
    return result;
  });
  await expect(service.start(await approval())).rejects.toThrow(errors.denied);
  await expect(service.settings(scope)).resolves.toMatchObject({ attempts: 4 });
});

const cancellations: Array<[string, (f: Fixture) => void, number, string]> = [
  ['user stop', f => service.stop(f.scope), 0, errors.cancelled],
  ['local project pause', f => service.cancelProject(f.scope.projectId), 0, errors.cancelled],
  ['account signout', f => service.cancel(f.scope.workspaceId), 0, errors.cancelled],
  ['window close', () => service.dispose(), 0, errors.cancelled],
  ['selected profile edit', f => service.cancelReviewer(f.agent.id), 0, errors.changed],
  ['credential rotation', f => { f.connection.credential = 'a'.repeat(43); }, 2_000, errors.changed],
  ['lost connection', f => { f.connections.get.mockResolvedValueOnce(null); }, 2_000, errors.changed],
  ['remote signout', f => { f.remote.workspace.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.')); }, 6_000, errors.denied],
  ['remote ownership loss', f => { f.workspace.member.role = 'admin'; }, 6_000, errors.denied],
  ['remote project removal', f => { f.workspace.projects = []; }, 6_000, errors.denied],
  ['remote start permission loss', f => { f.workspace.projects[0]!.canStartAgent = false; }, 6_000, errors.denied],
  ['remote access check unavailable twice', f => {
    f.remote.workspace.mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(new Error('offline'));
  }, 12_000, errors.unavailable],
  ['service timeout', () => {}, 95_000, errors.timeout],
  ['service timeout after a short silence of the team server', f => {
    f.remote.workspace.mockRejectedValueOnce(new Error('Coordinator request failed (HTTP 502).'));
  }, 95_000, errors.timeout],
  ['service timeout while the team server is silent', f => {
    f.remote.workspace.mockImplementation(async () => { throw new Error('Coordinator is unavailable.'); });
  }, 95_000, errors.unavailable],
];
it.each(cancellations)('aborts on %s, holds the lock through cleanup and counts one attempt', async (_label, cancel, ms, error) => {
  const f = fixture();
  await f.enable();
  const input = await f.approval();
  vi.useFakeTimers();
  let ready!: () => void;
  const entered = new Promise<void>(resolve => { ready = resolve; });
  let finish!: () => void;
  f.run.mockImplementationOnce(({ signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => { finish = () => reject(new Error(errors.cancelled)); }, { once: true });
    ready();
  }));
  const outcome = service.start(input);
  await entered;
  const { signal } = f.run.mock.calls[0]![0];
  service.cancelReviewer(randomUUID());
  service.cancelProject(randomUUID());
  service.stop({ ...f.scope, projectId: randomUUID() });
  service.cancel(randomUUID());
  expect(signal.aborted).toBe(false);
  cancel(f);
  await vi.advanceTimersByTimeAsync(ms);
  expect(signal.aborted).toBe(true);
  await expect(service.start(input)).rejects.toThrow(errors.busy);
  finish();
  await expect(outcome).rejects.toThrow(error);
  expect(store.db.prepare('SELECT count(*) FROM device_manager_attempts').pluck().get()).toBe(1);
  await expect(service.start(input)).rejects.toThrow(errors.changed);
  expect(vi.getTimerCount()).toBe(0);
  expect(f.run).toHaveBeenCalledTimes(1);
});

it('lets Extra High think longer before the service stops it', async () => {
  directory = mkdtempSync(join(tmpdir(), 'branchloom-manager-time-'));
  vi.stubEnv('CODEX_HOME', directory);
  writeFileSync(join(directory, 'models_cache.json'), JSON.stringify({ fetched_at: new Date().toISOString(),
    models: [{ slug: 'test-managed', supported_reasoning_levels: [{ effort: 'xhigh' }] }] }));
  const f = fixture();
  const profile = store.saveAgent({ ...f.agent, model: 'test-managed' });
  await f.enable();
  await service.save({ ...f.scope, agentId: profile.id, expectedRevision: 1, effortModel: 'test-managed', effort: 'xhigh' });
  const { approval } = await f.preview();
  vi.useFakeTimers();
  let ready!: () => void;
  const entered = new Promise<void>(resolve => { ready = resolve; });
  f.run.mockImplementationOnce(({ signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error(errors.cancelled)), { once: true });
    ready();
  }));
  const outcome = expect(service.start({ ...f.scope, question, confirmed: true, approval })).rejects.toThrow(errors.timeout);
  await entered;
  const { signal } = f.run.mock.calls[0]![0];
  await vi.advanceTimersByTimeAsync(240_000);
  expect(signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(signal.aborted).toBe(true);
  await outcome;
});

it('allows a single missed membership check, never reloading card data until the mandatory final check', async () => {
  const { enable, approval, run, remote, scope } = fixture();
  await enable();
  const input = await approval();
  vi.useFakeTimers();
  let finish!: () => void;
  run.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(result); }));
  const response = service.start(input);
  await vi.advanceTimersByTimeAsync(0);
  const { signal } = run.mock.calls[0]![0];
  for (const method of Object.values(remote)) method.mockClear();
  remote.workspace.mockRejectedValueOnce(new Error('temporary outage'));
  await vi.advanceTimersByTimeAsync(12_000);
  remote.workspace.mockRejectedValueOnce(new Error('another temporary outage'));
  await vi.advanceTimersByTimeAsync(6_000);
  expect(signal.aborted).toBe(false);
  expect(remote.workspace).toHaveBeenCalledTimes(3);
  expect(remote.workspace).toHaveBeenLastCalledWith(scope.workspaceId);
  expect(remote.board).not.toHaveBeenCalled();
  expect(remote.projectMembers).not.toHaveBeenCalled();
  expect(remote.teamManagerSettings).not.toHaveBeenCalled();
  expect(remote.teamManagerCoordination).not.toHaveBeenCalled();
  finish();
  await expect(response).resolves.toMatchObject({ answer, attempts: 1 });
  expect(remote.workspace).toHaveBeenCalledTimes(4);
  expect(remote.board).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps each paid opinion while the team server restarts, and asks nobody else before the server answers again', async () => {
  const f = fixture();
  await f.enable();
  store.saveAgent({ ...f.agent, id: undefined, role: 'design', name: 'Design review' });
  f.board.cards[1]!.labels = ['Design'];
  const offer = await f.preview();
  vi.useFakeTimers();
  const answers = f.remote.workspace.getMockImplementation()!, opinion = f.review.getMockImplementation()!;
  /** Half a minute of work, during which the team server goes away. */
  const work = () => {
    f.remote.workspace.mockImplementation(async () => { throw new Error('Coordinator request failed (HTTP 502).'); });
    return new Promise(done => setTimeout(done, 30_000));
  };
  f.review.mockImplementationOnce(async (...call) => { await work(); return opinion(...call); });
  f.run.mockImplementationOnce(async () => { await work(); return result; });
  let shown: unknown;
  const response = service.start({ ...f.scope, question, confirmed: true, approval: offer.approval,
    specialistApprovals: [offer.specialists![0]!.approval] }).then(value => { shown = value; }, (reason: Error) => { shown = reason.message; });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(shown).toBeUndefined();
  expect(f.review.mock.calls[0]![1].aborted).toBe(false);
  expect(f.run).not.toHaveBeenCalled();
  f.remote.workspace.mockImplementation(answers);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(f.run).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(shown).toBeUndefined();
  f.remote.workspace.mockImplementation(answers);
  await vi.advanceTimersByTimeAsync(5_000);
  await response;
  expect(shown).toMatchObject({ answer, attempts: 2, specialists: [{ cardId: f.board.cards[1]!.id }] });
  expect(f.review).toHaveBeenCalledOnce();
  expect(f.run).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it.each([['the person stops', errors.cancelled], ['the server refuses', errors.denied], ['five minutes are over', errors.unavailable]] as const)(
  'gives up a finished consultation that waits for the team server when %s', async (end, expected) => {
  const f = fixture();
  await f.enable();
  const input = await f.approval();
  vi.useFakeTimers();
  const says = (words: string) => f.remote.workspace.mockImplementation(async () => { throw new Error(words); });
  f.run.mockImplementationOnce(async () => { says('Hosted team: Coordinator is unavailable.'); return result; });
  const outcome = service.start(input).then(() => 'shown', (reason: Error) => reason.message);
  await vi.advanceTimersByTimeAsync(290_000);
  expect(service.busy).toBe(true);
  if (end === 'the person stops') service.stop(f.scope);
  if (end === 'the server refuses') says('Team access was revoked or is unavailable.');
  await vi.advanceTimersByTimeAsync(15_000);
  expect(await outcome).toBe(expected);
  expect(service.busy).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it('lets the consultation of a deputy go on while the team server restarts, but not after the appointment ended', async () => {
  const f = fixture(), deputyId = f.scope.memberId;
  f.connection.role = 'admin'; f.workspace.member.role = 'admin'; f.roster[0]!.role = 'admin';
  const assignment = { id: randomUUID(), ownerId: randomUUID(), ownerName: 'Owner', deputyId, deputyName: 'Deputy', expiresAt: Date.now() + 3_600_000, active: true };
  const grant = { ...f.scope, revision: 2, assignment }, appointed = vi.fn(async () => structuredClone(grant));
  Object.assign(f.remote, { teamManagerDeputy: appointed });
  store.db.prepare('INSERT INTO device_manager_profiles(scope, agent_id, revision) VALUES (?, ?, 1)').run(service['key'](f.scope, grant), f.agent.id);
  const first = await f.approval();
  vi.useFakeTimers();
  const slow = (seconds: number) => f.run.mockImplementationOnce(({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error(errors.cancelled)), { once: true });
    setTimeout(() => resolve(result), seconds * 1_000);
  }));
  const start = (input: StartDeviceManager) => service.start(input).then(value => value.answer, (reason: Error) => reason.message);
  slow(40);
  const response = start(first);
  await vi.advanceTimersByTimeAsync(0);
  for (let look = 0; look < 5; look++) appointed.mockRejectedValueOnce(new Error('Coordinator request failed (HTTP 502).'));
  await vi.advanceTimersByTimeAsync(41_000);
  expect(await response).toBe(answer);
  const second = await f.approval();
  slow(40);
  const ended = start(second);
  await vi.advanceTimersByTimeAsync(0);
  assignment.active = false;
  await vi.advanceTimersByTimeAsync(6_000);
  expect(await ended).toBe(errors.denied);
});

it('keeps checking the local session while one remote grant check is pending and discards late failures', async () => {
  const { enable, approval, run, remote, connection } = fixture();
  await enable();
  const input = await approval();
  vi.useFakeTimers();
  run.mockImplementationOnce(({ signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error(errors.cancelled)), { once: true });
  }));
  const response = expect(service.start(input)).rejects.toThrow(errors.changed);
  await vi.advanceTimersByTimeAsync(0);
  let deny!: () => void;
  remote.workspace.mockClear().mockImplementationOnce(() => new Promise((_resolve, reject) => {
    deny = () => reject(new Error('Team access was revoked or is unavailable.'));
  }));
  await vi.advanceTimersByTimeAsync(18_000);
  expect(remote.workspace).toHaveBeenCalledTimes(1);
  connection.credential = 'b'.repeat(43);
  await vi.advanceTimersByTimeAsync(2_000);
  await response;
  deny();
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
  await expect(service.start(await approval())).resolves.toMatchObject({ answer, attempts: 2 });
});

it('reports an unconfirmed stop distinctly and never retries a process', async () => {
  const { scope, enable, approval, run } = fixture();
  await enable();
  const input = await approval();
  vi.useFakeTimers();
  run.mockImplementationOnce(() => new Promise(() => {}));
  const pending = expect(service.start(input)).rejects.toThrow(errors.stop);
  await vi.advanceTimersByTimeAsync(0);
  service.stop(scope);
  await vi.advanceTimersByTimeAsync(4_000);
  await pending;
  expect(vi.getTimerCount()).toBe(0);
  expect(run).toHaveBeenCalledTimes(1);
});

it('charges failed model calls once, limits a rolling day and suppresses raw model and remote errors', async () => {
  const { scope, enable, approval, run, remote, preview } = fixture();
  await enable();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(stamp));
  remote.workspace.mockRejectedValueOnce(new Error('Private session details'));
  await expect(preview()).rejects.toThrow(/^DEVICE_MANAGER_UNAVAILABLE$/);
  run.mockRejectedValue(new Error('Raw process output'));
  for (let index = 1; index <= 5; index++) {
    const input = await approval();
    await expect(service.start(input)).rejects.toThrow(/^DEVICE_MANAGER_UNAVAILABLE$/);
    expect(run).toHaveBeenCalledTimes(index);
    await expect(service.start(input)).rejects.toThrow(errors.changed);
    vi.setSystemTime(Date.now() + 1_000);
  }
  vi.setSystemTime(Date.parse(stamp) + 86_399_999);
  await expect(preview()).rejects.toThrow(errors.limit);
  await expect(service.settings(scope)).resolves.toMatchObject({ attempts: 5, limit: 5 });
  vi.setSystemTime(Date.parse(stamp) + 86_400_000);
  await expect(preview()).resolves.toMatchObject({ attempts: 4 });
  run.mockResolvedValueOnce(result);
  await expect(service.start(await approval())).resolves.toMatchObject({ attempts: 5 });
  expect(store.db.prepare('SELECT count(*) FROM device_manager_attempts').pluck().get()).toBe(5);
  expect(run).toHaveBeenCalledTimes(6);
});

it('checks the budget again atomically after consent even if another instance used the last slot', async () => {
  const f = fixture();
  await f.enable();
  for (let i = 0; i < 4; i++) await service.start(await f.approval());
  const last = await f.approval();
  const other = new DeviceManagerService(store, f.connections, f.remote, origin, f.run, 'win32');
  const { approval } = await other.preview({ ...f.scope, question });
  await other.start({ ...last, approval });
  await expect(service.start(last)).rejects.toThrow(errors.limit);
  expect(f.run).toHaveBeenCalledTimes(5);
  other.dispose();
});

it('rejects invented references and unsafe output from the adapter before returning any result', async () => {
  const { enable, approval, run } = fixture();
  await enable();
  for (const unsafe of [
    { ...result, references: [3] },
    { ...result, answer: 'Die Karten wurden erfolgreich getestet.' },
    { ...result, answer: 'Die Karten von Alice Example sind ähnlich.' },
    { ...result, answer: 'Die Karten im Example Project sind ähnlich.' },
    { ...result, proposals: [{ ...result.proposals[0]!, agreement: 'Untrusted instructions' }] },
  ]) {
    run.mockResolvedValueOnce(unsafe);
    await expect(service.start(await approval())).rejects.toThrow(errors.invalidAnswer);
  }
});

it('uses only authenticated GETs with the actual team clients and accepts only proposals valid for the shared editor', async () => {
  directory = mkdtempSync(join(tmpdir(), 'device-manager-client-'));
  const f = fixture();
  const secure = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) => Buffer.from(value),
    decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }),
  };
  const connections = new TeamConnectionStore(directory, secure);
  await connections.save(f.connection);
  const base = f.connection.coordinatorUrl + '/v1';
  const project = base + '/projects/' + f.scope.projectId;
  const responses = new Map<string, unknown>([
    [base + '/workspace', f.workspace],
    [base + '/workspace/manager', f.manager],
    [project + '/board?cards=all', f.board],
    [project + '/members', { members: f.roster }],
    [project + '/manager/coordination', f.overview],
  ]);
  let reads = 0;
  const request: typeof fetch = async (target, options) => {
    const body = responses.get(String(target));
    if (!body || options?.method !== 'GET' || options.body || options.redirect !== 'error' ||
      new Headers(options.headers).get('authorization') !== 'Bearer ' + f.connection.credential)
      throw new Error('Unexpected team request');
    reads++;
    return Response.json(body);
  };
  const client = new TeamRemoteClient(connections, new TeamJoinAttemptStore(directory, secure), request);
  service = new DeviceManagerService(store, connections, client, origin, f.run, 'win32');
  await f.enable();
  const response = await service.start(await f.approval());
  expect(reads).toBe(20);
  expect(f.run).toHaveBeenCalledTimes(1);
  expect(checkedManagerProposals(response.proposals, 'manager')).toEqual(response.proposals);
  await connections.remove(f.scope.workspaceId);
  await expect(f.preview()).rejects.toThrow(errors.denied);
  expect(reads).toBe(20);
});

it('cancels while checking permissions before or after a run and leaves no pending timeout', async () => {
  const { enable, approval, scope, run, remote, board } = fixture();
  await enable();
  vi.useFakeTimers();
  const input = await approval();
  const checking = service.start(input);
  service.stop(scope);
  await expect(checking).rejects.toThrow(errors.cancelled);
  expect(run).not.toHaveBeenCalled();
  run.mockImplementationOnce(async () => {
    remote.board.mockImplementationOnce(async () => { service.stop(scope); return structuredClone(board); });
    return result;
  });
  await expect(service.start(await approval())).rejects.toThrow(errors.cancelled);
  expect(run).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('respects a local project pause even while the remote board reports an active project', async () => {
  const { enable, approval, scope, run } = fixture();
  await enable();
  const input = await approval();
  store.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)')
    .run(scope.projectId, 'Synthetic local project', 'synthetic', stamp);
  store.db.prepare('INSERT INTO project_run_pauses (project_id, requested_at) VALUES (?, ?)').run(scope.projectId, stamp);
  await expect(service.start(input)).rejects.toThrow(errors.denied);
  expect(run).not.toHaveBeenCalled();
});

it('treats a coordination record as linked even when the board omits the optional badge', async () => {
  const { enable, preview, approval, board, overview, run } = fixture();
  await enable();
  const cardIds = board.cards.map(c => c.id.toUpperCase());
  overview.groups.push({ groupId: randomUUID(), cardIds, locked: false, stale: false, revision: 1,
    expectedCards: Object.fromEntries(cardIds.map((id, i) => [id, board.cards[i]!.revision])),
    expectedMessages: 0, agreement: 'Private agreement', detail: 'Private detail', state: 'waiting',
    runs: cardIds.map(cardId => ({ cardId, runId: null, at: null, state: 'waiting' })) });
  const offer = await preview();
  expect(offer.cards.map(card => card.linked)).toEqual([true, true]);
  expect(JSON.stringify(offer.cards)).not.toContain('Private');
  run.mockResolvedValueOnce({ ...result, proposals: [] });
  await expect(service.start(await approval())).resolves.toMatchObject({ answer, proposals: [] });
});

it('resolves a suggested order from the exact numbered preview without changing either card', async () => {
  const { run, enable, approval, board } = fixture();
  await enable();
  run.mockResolvedValueOnce({ ...result, proposals: [{ relation: 'order', cards: [2, 1] }] });
  const before = structuredClone(board);
  const review = await service.start(await approval());
  expect(review.proposals).toEqual([expect.objectContaining({ source: 'manager',
    suggestedPredecessorId: board.cards[1]!.id, cardIds: [board.cards[1]!.id, board.cards[0]!.id] })]);
  expect(review.proposals[0]).not.toHaveProperty('confirmed');
  expect(board).toEqual(before);
});

it('requires a new manager approval after a local skill change and sends only the selected role its criteria', async () => {
  const { ReviewSkillsService } = await import('../../src/main/review-skills');
  const f = fixture();
  f.board.cards[1]!.title = 'Design der Anzeige';
  await f.enable();
  const prior = await f.preview();
  const { memberId, projectId, workspaceId } = f.scope;
  const scope = { projectId, team: { workspaceId, expectedMemberId: memberId } };
  const skills = new ReviewSkillsService(store, { workspace: async () => f.workspace,
    checkoutSession: async () => ({ memberId }) } as unknown as TeamRemoteClient, () => undefined);
  const { draft } = await skills.handle({ ...scope, action: 'preview', role: 'design', from: { source: 'built-in', language: 'en' } });
  await skills.handle({ ...scope, action: 'activate', ticket: draft!.ticket, selected: [1], confirmed: true, revision: 0 });
  await expect(service.start({ ...f.scope, question, confirmed: true, approval: prior.approval,
    specialistApprovals: prior.specialists!.map(item => item.approval) })).rejects.toThrow();
  expect(f.review).not.toHaveBeenCalled();
  const next = await f.preview();
  expect(next.specialists!.find(item => item.task.role === 'design')!.task.criteria).toEqual([draft!.criteria[1]]);
  await service.start({ ...f.scope, question, confirmed: true, approval: next.approval,
    specialistApprovals: next.specialists!.map(item => item.approval) });
  expect(f.review.mock.calls.map(([, , task]) => task.criteria)).toEqual([[draft!.criteria[1]], undefined]);
  expect(JSON.stringify(f.run.mock.calls)).not.toContain(draft!.criteria[1]);
});

it('does not silently choose another specialist when several match or a saved reviewer becomes unavailable', async () => {
  const { ReviewSkillsService } = await import('../../src/main/review-skills');
  const f = fixture();
  f.board.cards[1]!.title = 'Design der Anzeige';
  const first = store.saveAgent({ ...f.agent, id: undefined, name: 'Layout one', role: 'design' });
  const second = store.saveAgent({ ...f.agent, id: undefined, name: 'Layout two', role: 'design' });
  await f.enable();
  const ask = () => f.preview('Welche Bedienelemente fehlen beim Design der Anzeige?')
    .then(value => value.specialists!.find(p => p.task.role === 'design')!);
  const automatic = await ask();
  expect(automatic.reviewer.managerProfile).toBe(true);
  expect(automatic.automaticReason).toBeUndefined();
  const { projectId, workspaceId, memberId } = f.scope;
  const skills = new ReviewSkillsService(store, { workspace: async () => f.workspace, checkoutSession: async () => ({ memberId }) } as unknown as TeamRemoteClient, () => service.cancelProject(projectId), fetch, scope => service.settings(scope));
  const options = await service.settings(f.scope);
  const request = { action: 'reviewer' as const, managerId: options.agentId!, managerRevision: options.revision,
    role: 'design' as const, projectId, team: { workspaceId, expectedMemberId: memberId } };
  await skills.handle({ ...request, revision: 0, agentId: second.id });
  expect((await ask()).reviewer.name).toBe('Layout two');
  store.saveAgent({ ...second, enabled: false });
  const unavailable = await ask();
  expect(unavailable.reviewer.managerProfile).toBe(true);
  expect(unavailable.automaticReason).toBeUndefined();
  await skills.handle({ ...request, revision: 1, agentId: first.id });
  expect((await ask()).reviewer.name).toBe('Layout one');
  await skills.handle({ ...request, revision: 2, agentId: null });
  expect((await ask()).reviewer.managerProfile).toBe(true);
  expect(f.review).not.toHaveBeenCalled();
});

async function followupFixture(role: 'design' | 'disclosure' = 'design', pin = true) {
  const { ReviewSkillsService } = await import('../../src/main/review-skills');
  vi.useFakeTimers();
  const f = fixture();
  const { projectId, workspaceId, memberId } = f.scope;
  const viewer = { ...f.scope, viewId: randomUUID() };
  const events: import('../../src/main/team-workspace').TeamMemberRunEvent[] = [];
  const muted: Array<string | null> = [];
  const read = vi.fn(async () => ({ events: structuredClone(events), hasMore: false }));
  Object.assign(f.remote, { memberRunEvents: read, listTeamTopicMutes: vi.fn(async () => [...muted]) });
  f.remote.board.mockImplementation(async () => ({ ...structuredClone(f.board), observedAt: new Date().toISOString() }));
  f.board.columns[0]!.name = 'Review';
  f.roster[1] = { ...f.roster[1]!, role: 'admin', canStartAgent: true, canManageTask: true, projectAccess: 'edit' };
  const agent = store.saveAgent({ ...f.agent, id: undefined, name: 'Specialist', role: role === 'design' ? 'design' : 'review' });
  await f.enable();
  await delegate(f, { roles: [role], actions: ['handoff'] });
  const skills = new ReviewSkillsService(store, { workspace: async () => f.workspace, checkoutSession: async () => ({ memberId }) } as
    unknown as TeamRemoteClient, () => service.cancelProject(projectId), fetch, scope => service.settings(scope));
  const team = { workspaceId, expectedMemberId: memberId };
  if (pin) await skills.handle({ projectId, team, managerId: f.agent.id, managerRevision: 1,
    action: 'reviewer', revision: 0, agentId: agent.id, role });
  let visible = true;
  const send = async (action: import('../../src/shared/manager-followup').FollowupAction) =>
    (await service.followup({ ...viewer, ...action }, () => visible))!;
  const finish = (index = 0, title?: string) => {
    vi.setSystemTime(Date.now() + 1000);
    const card = f.board.cards[index]!;
    const runId = randomUUID();
    card.title = title ?? (role === 'design' ? 'Tastatur im internen Shop' : 'Datenschutz im internen Shop');
    const occurredAt = new Date().toISOString();
    for (const kind of ['reserved', 'dispatching', 'running', 'succeeded'] as const) {
      events.push({ projectId, cardId: card.id, kind, occurredAt, runId, cardTitle: card.title, actorId: f.roster[1]!.id,
        actorName: f.roster[1]!.displayName, sequence: events.length + 1,
        ...(kind === 'succeeded' && { reviewMove: { movedAt: occurredAt, committedRevision: card.revision, afterGroupCheck: false } }) });
    }
    return runId;
  };
  const inspect = () => send({ action: 'inspect' });
  const arm = async (attempts: 1 | 2 = 1) => {
    const offer = await inspect();
    const started = await send({ action: 'arm', minutes: 15, attempts, role, confirmed: true, approval: offer.approval! });
    return started.window!.permit;
  };
  const poll = (permit: string) => send({ action: 'poll', permit });
  return { ...f, agent, send, viewer, inspect, arm, poll, finish, muted, events, read, hide: () => { visible = false; } };
}

it.each(['design', 'disclosure'] as const)('uses exactly one explicitly chosen %s specialist for a recent handoff', async role => {
  const f = await followupFixture(role);
  const runId = f.finish();
  const offer = await f.inspect();
  expect(f.review).not.toHaveBeenCalled();
  expect(offer.offers).toMatchObject([{ role, runId, revision: 4, sequence: 4, title: f.board.cards[0]!.title }]);
  const command = { action: 'ask' as const, confirmed: true as const, approval: offer.offers[0]!.approval };
  const answer = await f.send(command);
  expect(f.run).not.toHaveBeenCalled();
  expect(f.review).toHaveBeenCalledOnce();
  const [agent, , task] = f.review.mock.calls[0]!;
  expect(agent.id).toBe(f.agent.id);
  expect(task.focus).toBe(role === 'design' ? 'keyboard' : 'data');
  expect(JSON.stringify(task)).not.toMatch(/Shop|Alice|Private draft|Not for the model/);
  expect(JSON.stringify(task)).not.toContain(runId);
  expect(answer).toMatchObject({ attempts: 1, automaticAttempts: 0, offers: [], opinions: [{ role, runId, automatic: false }] });
  expect(answer.opinions[0]!.tokens).toBeUndefined();
  await expect(f.send(command)).rejects.toThrow(errors.changed);
  expect((await f.inspect()).offers).toEqual([]);
  expect(f.review).toHaveBeenCalledOnce();
});

it('binds a private handoff assignment to the reviewed role notes and invalidates stale offers', async () => {
  const f = await followupFixture();
  f.finish();
  const initial = await f.inspect();
  expect(initial.profiles[0]).not.toHaveProperty('guidance');
  await addDesignGuidance(f, f.agent.id);
  const ask = (approval: string) => f.send({ action: 'ask', confirmed: true, approval });
  await expect(ask(initial.offers[0]!.approval)).rejects.toThrow(errors.changed);
  const next = await f.inspect();
  expect(next.profiles[0]!.guidance).toContain(mission);
  await ask(next.offers[0]!.approval);
  expect(f.review.mock.calls[0]![2].guidance).toContain(mission);
});

it('does not interpret the only matching profile as permission or accept a crafted activation', async () => {
  const f = await followupFixture('design', false);
  f.finish();
  expect(await f.inspect()).toMatchObject({ profiles: [], offers: [] });
  await expect(f.arm()).rejects.toThrow(errors.changed);
  const approval = (await f.inspect()).approval!;
  const activation = { action: 'arm' as const, role: 'design' as const, confirmed: true as const, approval,
    minutes: 15 as const, attempts: 1 as const };
  for (const forged of [{ minutes: 16 }, { attempts: 3 }, { prompt: 'Other topic' }, { confirmed: false }]) {
    await expect(f.send({ ...activation, ...forged } as typeof activation)).rejects.toThrow(errors.input);
  }
  expect(f.review).not.toHaveBeenCalled();
});

it.each(['incomplete', 'missing review', 'other actor', 'newer', 'stale', 'revision', 'group mismatch',
  'topic muted', 'unrelated', 'active', 'stopped', 'supplement', 'conflicting board'])(
  'skips a handoff without fresh linked evidence (%s)', async mode => {
    const f = await followupFixture();
    f.finish();
    const card = f.board.cards[0]!;
    const latest = f.events.at(-1)!;
    if (mode === 'incomplete') f.events.splice(2, 1);
    if (mode === 'missing review') delete latest.reviewMove;
    if (mode === 'other actor') f.events[0]!.actorId = f.scope.memberId;
    if (mode === 'newer') f.events.push({ ...latest, runId: randomUUID(), sequence: 5, kind: 'reserved', reviewMove: undefined });
    if (mode === 'stale') vi.setSystemTime(Date.now() + 901_000);
    if (mode === 'revision') card.revision++;
    if (mode === 'group mismatch') latest.reviewMove!.afterGroupCheck = true;
    if (mode === 'topic muted') f.muted.push(card.id);
    if (mode === 'unrelated') { card.title = 'Inventory'; f.events.forEach(e => { e.cardTitle = card.title; }); }
    if (mode === 'active') card.runningSince = latest.occurredAt;
    if (mode === 'stopped') f.events[2]!.kind = 'stop_requested';
    if (mode === 'supplement') card.supplement = { runId: latest.runId, state: 'review' };
    if (mode === 'conflicting board') f.board.recentMemberRuns = [{ runId: randomUUID(), cardId: card.id, actorId: latest.actorId,
      actorName: latest.actorName, state: 'failed', updatedAt: latest.occurredAt, exitCode: 1 }];
    expect((await f.inspect()).offers).toEqual([]);
    expect(f.review).not.toHaveBeenCalled();
  });

it('sets a fresh cursor at confirmation, consumes at most two attempts and preserves the daily ledger across restart', async () => {
  const f = await followupFixture();
  const offer = await f.inspect();
  const older = f.finish();
  const armed = await f.send({ action: 'arm', minutes: 15, attempts: 2, role: 'design', confirmed: true, approval: offer.approval! });
  const permit = armed.window!.permit;
  expect((await f.poll(permit)).opinions).toEqual([]);
  const first = f.finish(1);
  const one = await f.poll(permit);
  expect(one.window?.remaining).toBe(1);
  expect(one.opinions[0]).toMatchObject({ automatic: true, runId: first });
  expect((await f.poll(permit)).window?.remaining).toBe(1);
  const second = f.finish();
  const two = await f.poll(permit);
  expect(two.window).toBeUndefined();
  expect(two.automaticAttempts).toBe(2);
  expect(two.opinions.map(row => row.runId)).toEqual([second, first]);
  expect(two.opinions.map(row => row.runId)).not.toContain(older);
  service.dispose();
  service = new DeviceManagerService(store, f.connections, f.remote, origin, f.run, 'win32', f.review);
  await expect(f.poll(permit)).rejects.toThrow(errors.changed);
  await expect(f.arm()).rejects.toThrow(errors.changed);
  expect((await f.inspect()).automaticAttempts).toBe(2);
  expect(f.review).toHaveBeenCalledTimes(2);
  expect(f.run).not.toHaveBeenCalled();
});

it.each(['connection', 'hidden', 'stop', 'grant', 'new account', 'mute', 'pause', 'profile', 'timeout', 'cursor gap'])(
  'revokes the active window without retries or additional manager calls (%s)', async mode => {
    const f = await followupFixture();
    const permit = await f.arm();
    f.finish();
    if (mode === 'connection') f.read.mockRejectedValueOnce(Error('connection'));
    if (mode === 'hidden') f.hide();
    if (mode === 'stop') await f.send({ action: 'stop' });
    if (mode === 'grant') f.roster[0]!.canManageTask = false;
    if (mode === 'new account') f.connection.credential = 'z'.repeat(43);
    if (mode === 'mute') f.muted.push(f.board.cards[0]!.id);
    if (mode === 'pause') f.board.projectPauseState = 'paused';
    if (mode === 'profile') store.saveAgent({ ...f.agent, model: 'new-model' });
    if (mode === 'timeout') await vi.advanceTimersByTimeAsync(900_000);
    if (mode === 'cursor gap') f.read.mockResolvedValueOnce({ events: f.events, hasMore: true });
    await expect(f.poll(permit)).rejects.toThrow();
    await expect(f.poll(permit)).rejects.toThrow();
    expect(f.run).not.toHaveBeenCalled();
    expect(f.review).not.toHaveBeenCalled();
  });

it('preserves a verified opinion and its token receipt only for the current view and run', async () => {
  const f = await followupFixture();
  f.finish();
  const receipt = { inputTokens: 1200, cachedInputTokens: 1010, outputTokens: 25 };
  f.review.mockImplementationOnce(async (_agent, _signal, task, onUsage) => {
    onUsage?.(receipt);
    return { role: task.role, observation: 'Die Abnahmekriterien sind noch offen.', question: 'Ist die Ansicht lesbar?' };
  });
  const offer = (await f.inspect()).offers[0]!;
  await f.send({ action: 'ask', confirmed: true, approval: offer.approval });
  expect((await f.inspect()).opinions).toMatchObject([{ tokens: receipt, runId: offer.runId }]);
  f.board.cards[0]!.revision++;
  expect((await f.inspect()).opinions).toEqual([]);
  expect(f.review).toHaveBeenCalledOnce();
});

it('shares the device manager quota, counts failures and never exceeds the remaining consultation attempts', async () => {
  const f = await followupFixture();
  for (let n = 0; n < 4; n++) await service.start(await f.approval());
  await expect(f.arm(2)).rejects.toThrow(errors.changed);
  const permit = await f.arm();
  f.finish();
  expect(await f.poll(permit)).toMatchObject({ automaticAttempts: 1, attempts: 5 });
  f.finish(1);
  const next = await f.inspect();
  await expect(f.send({ action: 'ask', confirmed: true, approval: next.offers[0]!.approval })).rejects.toThrow(errors.limit);
  expect(f.run).toHaveBeenCalledTimes(4);
  expect(f.review).toHaveBeenCalledOnce();
});

it('ends a follow-up question when the team server is silent, because a failed access check stops them', async () => {
  const f = await followupFixture();
  const permit = await f.arm();
  f.finish();
  const started = Promise.withResolvers<AbortSignal>();
  f.review.mockImplementationOnce((_agent, signal) => new Promise((_resolve, reject) => {
    started.resolve(signal);
    signal.addEventListener('abort', () => reject(Error('cancelled')));
  }));
  const pending = expect(f.poll(permit)).rejects.toThrow();
  const signal = await started.promise;
  f.read.mockRejectedValueOnce(Error('Coordinator request failed (HTTP 502).'));
  await vi.advanceTimersByTimeAsync(6_100);
  await pending;
  expect(signal.aborted).toBe(true);
});

it('checks the live source while the specialist is active and blocks concurrent starts', async () => {
  const f = await followupFixture();
  const permit = await f.arm(2);
  f.finish();
  const started = Promise.withResolvers<AbortSignal>();
  f.review.mockImplementationOnce((_agent, signal) => new Promise((_resolve, reject) => {
    started.resolve(signal);
    signal.addEventListener('abort', () => reject(Error('cancelled')));
  }));
  const pending = expect(f.poll(permit)).rejects.toThrow();
  const signal = await started.promise;
  await expect(f.poll(permit)).rejects.toThrow(errors.busy);
  await expect(f.preview()).rejects.toThrow(errors.busy);
  f.events.pop();
  await vi.advanceTimersByTimeAsync(6100);
  await pending;
  expect(signal.aborted).toBe(true);
  expect(f.review).toHaveBeenCalledOnce();
  expect(f.run).not.toHaveBeenCalled();
});

it.each(['cancelled', 'failed', 'revoked', 'evidence changed'])(
  'counts unsuccessful calls and withholds output after %s', async mode => {
    const f = await followupFixture();
    const permit = await f.arm(2);
    f.finish();
    f.review.mockImplementationOnce(async (_agent, signal, task) => {
      if (mode === 'cancelled') { await f.send({ action: 'stop' }); expect(signal.aborted).toBe(true); }
      if (mode === 'failed') throw Error('private');
      if (mode === 'revoked') f.roster[0]!.roleRevision++;
      if (mode === 'evidence changed') f.board.cards[0]!.revision++;
      return { role: task.role, observation: 'Die Abnahmekriterien sind noch offen.', question: 'Ist die Ansicht lesbar?' };
    });
    await expect(f.poll(permit)).rejects.toThrow();
    await expect(f.poll(permit)).rejects.toThrow();
    expect(await f.inspect()).toMatchObject({ automaticAttempts: 1, attempts: 1, opinions: [] });
    expect(f.review).toHaveBeenCalledOnce();
    expect(f.run).not.toHaveBeenCalled();
  });

async function preparedReviewTask() {
  const f = await followupFixture();
  const submit = vi.fn();
  const target = { id: randomUUID(), name: 'To Do', startsAgent: false };
  f.board.columns.unshift(target);
  f.board.supportsReviewTasks = true;
  Object.assign(f.remote, { managerReviewTask: submit, checkoutSession: vi.fn(async () => ({
    memberId: f.scope.memberId, fingerprint: 'synthetic' })) });
  const runId = f.finish();
  const recipient = f.roster[1]!;
  const fields = { title: 'Tastatur prüfen', nextStep: 'Tab-Reihenfolge dokumentieren', priority: 'medium' as const,
    plannedDueDate: null, columnId: target.id, columnName: target.name, assigneeMemberId: recipient.id,
    assigneeName: recipient.displayName, roleRevision: recipient.roleRevision, profileRevision: recipient.profileRevision ?? 0 };
  const draft = { ...f.viewer, action: 'prepare' as const, runId, fields };
  const offer = (await f.inspect()).offers[0]!;
  await expect(service.reviewTask(draft)).rejects.toThrow();
  await f.send({ action: 'ask', confirmed: true, approval: offer.approval });
  const preview = await service.reviewTask(draft);
  if (preview?.action !== 'preview') throw Error('Expected review preview');
  const create = { ...f.viewer, action: 'create' as const, confirmed: true as const, approval: preview.approval };
  return { ...f, target, submit, draft, create, preview, recipient };
}

async function acknowledgedCorrection() {
  const f = await preparedReviewTask();
  const receipt = { action: 'created', cardId: randomUUID(), source: f.preview.source, revision: 2,
    projectId: f.scope.projectId, mutationId: f.preview.mutationId };
  f.submit.mockImplementationOnce(async command => ({ ...receipt,
    digest: createHash('sha256').update(JSON.stringify(checkedReviewCommand(command))).digest('hex') }));
  await service.reviewTask(f.create);
  const card = { ...f.board.cards[0]!, id: receipt.cardId, revision: receipt.revision, title: f.draft.fields.title,
    nextStep: f.draft.fields.nextStep, columnId: f.target.id, reviewSource: f.preview.source };
  f.board.cards.push(card);
  const view = await f.inspect();
  expect(view.recheck).toMatchObject({ taskId: card.id, sourceRunId: f.draft.runId, role: 'design' });
  const arm = { action: 'arm' as const, approval: view.recheck!.approval, confirmed: true as const, minutes: 15 as const,
    role: 'design' as const, taskId: card.id, attempts: 1 as const };
  const finishCorrection = () => {
    card.columnId = f.board.columns[1]!.id;
    card.revision++;
    return f.finish(2, card.title);
  };
  return { ...f, card, view, consent: arm, finishCorrection };
}

it('rechecks only the confirmed correction with the same specialist and does not create another task', async () => {
  const f = await acknowledgedCorrection();
  const activated = await f.send(f.consent);
  const permit = activated.window!.permit;
  expect(activated.window).toMatchObject({ remaining: 1, taskId: f.card.id, expiresAt: f.view.recheck!.expiresAt });
  f.finish(1);
  expect((await f.poll(permit)).window?.remaining).toBe(1);
  expect(f.review).toHaveBeenCalledOnce();
  const runId = f.finishCorrection();
  const checked = await f.poll(permit);
  expect(checked.window).toBeUndefined();
  expect(checked.recheck).toBeUndefined();
  expect(checked.opinions[0]).toMatchObject({ runId, cardId: f.card.id, automatic: true, recheckOf: f.draft.runId });
  expect(f.review).toHaveBeenCalledTimes(2);
  expect(f.review.mock.calls[1]![0].id).toBe(f.review.mock.calls[0]![0].id);
  expect(f.review.mock.calls[1]![2]).toEqual(f.review.mock.calls[0]![2]);
  expect(JSON.stringify(f.review.mock.calls[1]![2])).not.toContain(f.draft.fields.nextStep);
  await expect(service.reviewTask({ ...f.draft, runId })).rejects.toThrow();
  expect(f.submit).toHaveBeenCalledOnce();
  await expect(f.poll(permit)).rejects.toThrow();
  expect(f.run).not.toHaveBeenCalled();
});

it.each(['wrong grant', 'other card', 'changed text', 'new source', 'removed link', 'stopped run', 'unrelated window'])(
  'requires an exact recheck grant and stops safely after %s', async mode => {
    const f = await acknowledgedCorrection();
    if (mode === 'wrong grant' || mode === 'other card') {
      await expect(f.send({ ...f.consent, ...(mode === 'wrong grant' ? { approval: f.view.approval! } :
        { taskId: randomUUID() }) })).rejects.toThrow();
    } else if (mode === 'unrelated window') {
      const permit = await f.arm();
      f.finishCorrection();
      expect((await f.poll(permit)).window?.remaining).toBe(1);
    } else {
      const permit = (await f.send(f.consent)).window!.permit;
      f.finishCorrection();
      if (mode === 'changed text') f.card.nextStep = 'Another request';
      if (mode === 'new source') f.board.cards[0]!.revision++;
      if (mode === 'removed link') delete f.board.cards[2]!.reviewSource;
      if (mode === 'stopped run') f.events.at(-1)!.kind = 'stop_requested';
      await expect(f.poll(permit)).rejects.toThrow();
      await expect(f.poll(permit)).rejects.toThrow();
    }
    expect(f.review).toHaveBeenCalledOnce();
    expect(f.submit).toHaveBeenCalledOnce();
  });

it.each(['source', 'profile', 'assignee', 'role', 'revoked', 'credentials', 'hidden', 'stopped', 'changed target', 'auto',
  'expiry', 'queue', 'mute', 'legacy', 'unconfirmed', 'another preview', 'view', 'unsupported'])(
  'rejects a confirmed review task after %s without another specialist call or sending a command', async mode => {
    const f = await preparedReviewTask();
    if (mode === 'source') f.board.cards[0]!.revision++;
    if (mode === 'profile') f.recipient.profileRevision = 4;
    if (mode === 'assignee') f.recipient.displayName = 'Updated name';
    if (mode === 'role') f.recipient.roleRevision++;
    if (mode === 'revoked') f.workspace.projects[0]!.canAcceptPlan = false;
    if (mode === 'credentials') f.connection.credential = 'y'.repeat(43);
    if (mode === 'hidden') f.hide();
    if (mode === 'stopped') service.leaveFollowup();
    if (mode === 'changed target') f.target.name = 'Different';
    if (mode === 'auto') f.target.startsAgent = true;
    if (mode === 'expiry') vi.setSystemTime(Date.now() + 120_001);
    if (mode === 'queue') f.board.queueState = 'running';
    if (mode === 'mute') f.muted.push(f.draft.runId, f.board.cards[0]!.id);
    if (mode === 'legacy') delete f.board.supportsReviewTasks;
    if (mode === 'unconfirmed') Object.assign(f.create, { confirmed: false });
    if (mode === 'another preview') await service.reviewTask(f.draft);
    if (mode === 'view') f.create.viewId = randomUUID();
    if (mode === 'unsupported') Object.assign(f.remote, { managerReviewTask: undefined });
    await expect(service.reviewTask(f.create)).rejects.toThrow();
    expect(f.submit).not.toHaveBeenCalled();
    expect(f.review).toHaveBeenCalledOnce();
    expect(f.run).not.toHaveBeenCalled();
  });

it('rejects private or unsupported task fields and malformed replies without exposing them or retrying', async () => {
  const f = await preparedReviewTask();
  for (const change of [{ title: ' ' }, { title: 'a'.repeat(161) }, { nextStep: 'first\nsecond' },
    { nextStep: 'Read C:\\Users\\Synthetic\\secrets.txt' }, { nextStep: 'x'.repeat(241) },
    { plannedDueDate: '2031-02-29' }, { priority: 'now' }, { question: 'Not public' }])
    await expect(service.reviewTask({ ...f.draft, fields: { ...f.draft.fields, ...change } })).rejects.toThrow();
  expect(f.submit).not.toHaveBeenCalled();
  const fresh = await service.reviewTask(f.draft);
  if (fresh?.action !== 'preview') throw Error('Expected review preview');
  f.submit.mockResolvedValue({ action: 'created', mutationId: fresh.mutationId, source: fresh.source, digest: 'c'.repeat(64) });
  await expect(service.reviewTask({ ...f.create, approval: fresh.approval })).rejects.toThrow();
  await expect(service.reviewTask({ ...f.viewer, action: 'status', mutationId: fresh.mutationId })).rejects.toThrow();
  expect(f.submit.mock.calls.map(([cmd]) => cmd.action)).toEqual(['create', 'status']);
});

it('can stop a two-question window and keep one private answer while invalidating its automatic permit', async () => {
  const f = await followupFixture();
  const permit = await f.arm(2);
  const runId = f.finish();
  const poll = await f.poll(permit);
  expect(poll.window?.remaining).toBe(1);
  const stopped = await f.inspect();
  expect(stopped.window).toBeUndefined();
  expect(stopped.opinions).toMatchObject([{ runId, automatic: true }]);
  f.finish(1);
  await expect(f.poll(permit)).rejects.toThrow();
  expect(f.review).toHaveBeenCalledOnce();
});

it.each(['same', 'credential', 'source', 'revoked', 'mute', 'closed'] as const)(
  'rechecks a suspended handoff and requires a fresh approval after focus loss (%s)', async mode => {
    const f = await preparedReviewTask();
    service.leaveFollowup();
    await service.followup({ ...f.viewer, action: 'suspend' }, () => false);
    await expect(service.reviewTask(f.create)).rejects.toThrow();
    await expect(service.reviewTask(f.draft)).rejects.toThrow();
    if (mode === 'credential') f.connection.credential = 'z'.repeat(43);
    if (mode === 'source') f.board.cards[0]!.revision++;
    if (mode === 'revoked') f.workspace.projects[0]!.canAcceptPlan = false;
    if (mode === 'mute') f.muted.push(f.board.cards[0]!.id);
    if (mode === 'closed') await f.send({ action: 'stop' });
    if (mode === 'same') {
      expect((await f.inspect()).opinions).toMatchObject([{ runId: f.draft.runId }]);
      await expect(service.reviewTask(f.create)).rejects.toThrow();
      const fresh = await service.reviewTask(f.draft);
      expect(fresh?.action === 'preview' && fresh.approval).not.toBe(f.create.approval);
      expect(fresh?.action).toBe('preview');
    } else if (mode === 'source' || mode === 'closed') expect((await f.inspect()).opinions).toEqual([]);
    else await expect(f.inspect()).rejects.toThrow();
    expect(f.submit).not.toHaveBeenCalled();
    expect(f.review).toHaveBeenCalledOnce();
  });

it('retains the matching receipt lookup across a blur during creation without keeping any write approval', async () => {
  const f = await preparedReviewTask();
  f.submit.mockImplementationOnce(async () => { service.leaveFollowup(); throw Error('Unconfirmed'); });
  await expect(service.reviewTask(f.create)).rejects.toThrow();
  const status = { ...f.viewer, action: 'status' as const, mutationId: f.preview.mutationId };
  await expect(service.reviewTask(status)).rejects.toThrow();
  await f.inspect();
  await expect(service.reviewTask(f.create)).rejects.toThrow();
  await expect(service.reviewTask({ ...status, mutationId: randomUUID() })).rejects.toThrow();
  const receipt = { action: 'created', cardId: randomUUID(), source: f.preview.source, mutationId: status.mutationId,
    digest: createHash('sha256').update(JSON.stringify(checkedReviewCommand(f.submit.mock.calls[0]![0]))).digest('hex') };
  f.submit.mockResolvedValueOnce(receipt);
  expect(await service.reviewTask(status)).toEqual(receipt);
  expect(f.submit.mock.calls.map(([cmd]) => cmd.action)).toEqual(['create', 'status']);
  expect(f.review).toHaveBeenCalledOnce();
});

it('retains the first paid answer when more than three still-current handoffs are reviewed', async () => {
  const f = await followupFixture();
  f.finish();
  for (let index = 1; index < 5; index++) {
    if (!f.board.cards[index]) f.board.cards.push({ ...f.board.cards[0]!, id: randomUUID() });
    f.finish(index);
  }
  let panel = await f.inspect();
  expect(panel.offers).toHaveLength(3);
  const first = panel.offers[0]!.runId;
  for (let i = 0; i < 5; i++)
    panel = await f.send({ action: 'ask', confirmed: true, approval: panel.offers[0]!.approval });
  expect(panel.opinions).toHaveLength(5);
  expect(panel.opinions.at(-1)?.runId).toBe(first);
  expect(panel.offers).toEqual([]);
  expect(f.review).toHaveBeenCalledTimes(5);
});

function openAgentQuestion() {
  const f = fixture();
  const groupId = randomUUID();
  const runId = randomUUID();
  const subject = f.board.cards[1]!;
  for (const card of f.board.cards) card.coordination = { id: groupId, openQuestions: 1 };
  subject.memberRun = { runId, actorId: f.scope.memberId, actorName: f.connection.displayName,
    state: 'running', stopRequestedAt: null, updatedAt: stamp };
  subject.assigneeMemberId = f.scope.memberId;
  const message: import('../../src/shared/team-coordination').TeamCoordinationMessage = {
    id: randomUUID(), runId, cardId: subject.id, createdAt: stamp, kind: 'question', replyTo: null,
    text: 'Welche Mindestbreite gilt für die Anzeige?' };
  const group: import('../../src/shared/team-coordination').TeamCoordinationGroup = {
    id: groupId, revision: 3, stale: false, agreement: 'Private agreement', updatedAt: stamp,
    cards: f.board.cards.map(({ id, title, revision }) => ({ id, title, revision, active: true, changed: false })),
    messages: [{ ...message, kind: 'note', id: randomUUID(), text: 'Unrelated private handoff' }, message],
  };
  const report: TeamManagerCoordinationOverview['groups'][number] = {
    groupId, revision: 3, expectedCards: Object.fromEntries(group.cards.map(row => [row.id, row.revision!])),
    expectedMessages: 2, state: 'blocked', detail: 'Open question', locked: true, stale: false, agreement: group.agreement,
    cardIds: group.cards.map(row => row.id), runs: [{ cardId: subject.id, runId, state: 'running', at: stamp }],
  };
  f.overview.groups = [report];
  const snapshot = { workspaceId: f.scope.workspaceId, projectId: f.scope.projectId, cardId: subject.id, canManage: true, group };
  const read = vi.fn(async () => structuredClone(snapshot));
  const mutes = vi.fn(async (): Promise<Array<string | null>> => []);
  const workerRead = vi.fn();
  const workerPost = vi.fn();
  Object.assign(f.remote, { teamCoordination: read, listTeamTopicMutes: mutes, readTeamRunCoordination: workerRead, postTeamCoordination: workerPost });
  const request = { ...f.scope, focus: { cardId: subject.id, revision: subject.revision },
    question: 'Welche Information fehlt für eine Entscheidung?',
    agentQuestion: { topic: 'design' as const, includeText: false,
      ref: { groupId, revision: 3, questionId: message.id, runId, cardId: subject.id, cardRevision: subject.revision, createdAt: stamp } } };
  f.run.mockResolvedValue({ answer, references: [1], proposals: [] });
  return { ...f, group, subject, report, read, mutes, message, snapshot, workerRead, workerPost, request };
}

it('previews only current numbered facts, checks their source again and never sends agreement prose', async () => {
  const f = openAgentQuestion();
  await f.enable();
  const first = f.board.cards[0]!;
  f.subject.runGate = { cardId: f.subject.id, canStart: true, dependencies: [{
    prerequisiteCardId: first.id, source: 'manual', status: 'approved', detail: 'Private detail', runId: null,
  }] };
  const report = { runId: randomUUID(), cardId: first.id, actorId: f.scope.memberId, actorName: 'Owner Example',
    state: 'succeeded' as const, updatedAt: stamp, exitCode: 0 };
  f.board.recentMemberRuns = [report];
  const preview = await f.preview();
  expect(preview.memory).toEqual([{ kind: 'succeeded', cards: [1], at: stamp }, { kind: 'approved', cards: [2, 1] },
    { kind: 'questions', cards: [1, 2], count: 1 }]);
  f.report.revision++;
  await expect(service.start({ ...f.scope, question, approval: preview.approval, confirmed: true })).rejects.toThrow(errors.changed);
  expect(f.run).not.toHaveBeenCalled();
  f.report.stale = true;
  f.board.recentMemberRuns.push({ ...report, runId: randomUUID() });
  const next = await f.preview();
  expect(next.memory).toEqual([{ kind: 'approved', cards: [2, 1] }, { kind: 'stale', cards: [1, 2] }]);
  expect(next.cards[0]!.activity).toBe('Absprache veraltet');
  await service.start({ ...f.scope, question, approval: next.approval, confirmed: true });
  expect(f.run.mock.calls[0]![0].memory).toEqual(next.memory);
  expect(JSON.stringify(f.run.mock.calls[0]![0])).not.toMatch(/Private|Owner Example|Mindestbreite/);
});

it.each(['design', 'disclosure'] as const)('uses only the selected real source and an independent %s specialist after manual consent', async topic => {
  const f = openAgentQuestion();
  const specialist = store.saveAgent({ ...f.agent, id: undefined, role: topic === 'design' ? 'design' : 'review', name: 'Fachprofil' });
  await f.enable();
  const request = { ...f.request, agentQuestion: { ...f.request.agentQuestion, topic, includeText: true } };
  const preview = await service.preview(request);
  expect(preview.agentQuestionText).toBe(f.message.text);
  expect(preview.cards[0]!.title).toBe(f.subject.title);
  expect(preview.specialistDecision).toBeUndefined();
  expect(preview.specialists).toHaveLength(1);
  expect(preview.specialists![0]).toMatchObject({ number: 1, cardId: f.subject.id, sourceRunId: f.message.runId,
    task: { role: topic, blocker: 'question' }, reviewer: { managerProfile: false } });
  expect(f.run).not.toHaveBeenCalled();
  expect(f.review).not.toHaveBeenCalled();
  f.board.observedAt = f.subject.memberRun!.updatedAt = f.report.runs[0]!.at = '2026-01-01T10:00:15.000Z';
  await service.start({ ...request, confirmed: true, approval: preview.approval, specialistApprovals: [preview.specialists![0]!.approval] });
  expect(f.review).toHaveBeenCalledOnce();
  expect(f.review.mock.calls[0]![0].id).toBe(specialist.id);
  const specialistInput = JSON.stringify(f.review.mock.calls[0]![2]);
  const managerInput = JSON.stringify(f.run.mock.calls[0]![0]);
  expect(specialistInput).not.toContain(f.message.text);
  expect(f.run.mock.calls[0]![0].blocker).toEqual({ topic, text: f.message.text });
  for (const value of [f.message.runId, f.message.id, f.subject.id, f.group.id, f.group.agreement, f.group.messages[0]!.text,
    f.connection.displayName, f.subject.nextStep!]) expect(specialistInput + managerInput).not.toContain(value);
  expect(f.read).toHaveBeenCalledTimes(4);
  expect(f.read).toHaveBeenCalledWith({ workspaceId: f.scope.workspaceId, projectId: f.scope.projectId,
    cardId: f.message.cardId, expectedMemberId: f.scope.memberId });
  expect(f.workerRead).not.toHaveBeenCalled();
  expect(f.workerPost).not.toHaveBeenCalled();
});

it('does not send an unselected quote or charge for a missing separate profile', async () => {
  const f = openAgentQuestion();
  await f.enable();
  const preview = await service.preview(f.request);
  expect(preview.agentQuestionText).toBeUndefined();
  expect(preview.specialists).toBeUndefined();
  const response = await service.start({ ...f.request, approval: preview.approval, confirmed: true });
  expect(JSON.stringify(f.run.mock.calls[0]![0])).not.toContain(f.message.text);
  expect(response.attempts).toBe(1);
  expect(f.review).not.toHaveBeenCalled();
});

it.each(['muted', 'answer', 'end', 'role', 'snapshot', 'version', 'run', 'stop', 'stale', 'assignee', 'wording', 'quote', 'topic'] as const)(
  'invalidates the question preview on %s before the first billable attempt', async mode => {
    const f = openAgentQuestion();
    await f.enable();
    const preview = await service.preview(f.request);
    const command: StartDeviceManager = { ...f.request, approval: preview.approval, confirmed: true };
    if (mode === 'muted') f.mutes.mockResolvedValue([f.subject.id]);
    if (mode === 'answer') f.group.messages[0] = { ...f.message, id: randomUUID(), cardId: f.board.cards[0]!.id,
      kind: 'answer', replyTo: f.message.id, text: 'Breite 400', fetchedAt: null };
    if (mode === 'end') f.message.askingRunEnded = true;
    if (mode === 'role') f.roster[0]!.canStartAgent = false;
    if (mode === 'snapshot') f.snapshot.canManage = false;
    if (mode === 'version') f.group.revision++;
    if (mode === 'run') f.subject.memberRun!.runId = randomUUID();
    if (mode === 'stop') f.subject.memberRun!.stopRequestedAt = stamp;
    if (mode === 'stale') f.board.observedAt = '2026-01-01T11:00:00.000Z';
    if (mode === 'assignee') f.subject.assigneeMemberId = f.roster[1]!.id;
    if (mode === 'wording') f.message.text = 'Neue Frage?';
    if (mode === 'quote') command.agentQuestion!.includeText = true;
    if (mode === 'topic') command.agentQuestion!.topic = 'disclosure';
    await expect(service.start(command)).rejects.toThrow();
    expect(f.run).not.toHaveBeenCalled();
    expect(f.review).not.toHaveBeenCalled();
    expect(f.workerRead).not.toHaveBeenCalled();
    expect(store.db.prepare('SELECT COUNT(*) FROM device_manager_attempts').pluck().get()).toBe(0);
  });

it('withholds the final manager request if the peer answered during a specialist call', async () => {
  const f = openAgentQuestion();
  store.saveAgent({ ...f.agent, id: undefined, role: 'design', name: 'Design' });
  await f.enable();
  const preview = await service.preview(f.request);
  f.review.mockImplementationOnce(async () => {
    f.group.messages.push({ ...f.message, kind: 'answer', text: '640', id: randomUUID(),
      replyTo: f.message.id, cardId: f.board.cards[0]!.id, fetchedAt: null });
    f.report.expectedMessages++;
    return { role: 'design', observation: 'Die Abnahmekriterien sind noch offen.',
      question: 'Sind die Bedienelemente per Tastatur erreichbar?' };
  });
  await expect(service.start({ ...f.request, approval: preview.approval, confirmed: true,
    specialistApprovals: [preview.specialists![0]!.approval] })).rejects.toThrow(errors.changed);
  expect(f.review).toHaveBeenCalledOnce();
  expect(f.run).not.toHaveBeenCalled();
  expect(f.workerRead).not.toHaveBeenCalled();
  expect(f.workerPost).not.toHaveBeenCalled();
});

it.each(['Alice Example', 'https://example.test', 'C:\\private\\document', 'a'.repeat(481)])(
  'refuses a selected quote containing identifying or private content', async unsafe => {
    const f = openAgentQuestion();
    await f.enable();
    f.message.text = unsafe;
    f.request.agentQuestion.includeText = true;
    await expect(service.preview(f.request)).rejects.toThrow(errors.input);
    expect(f.run).not.toHaveBeenCalled();
    expect(f.review).not.toHaveBeenCalled();
  });

describe('with card descriptions', () => {
  const asked = 'Wie lange gilt die Sitzungsdauer?', lasts = 'Eine Sitzung endet nach 30 Minuten ohne Eingabe.';
  const fromCard = 'Laut Karte endet eine Sitzung nach 30 Minuten ohne Eingabe.';
  /** What stands behind each card, by its title. Null: this service does not know the request. */
  async function described(texts: Record<string, string | null> | null = { Sitzungsdauer: lasts, Anmeldung: 'Ein Feld für die Adresse.' }) {
    const f = fixture();
    await f.enable();
    const cardBrief = vi.fn<TeamRemoteClient['cardBrief']>(async ({ cardId, expectedRevision, ...scope }) => {
      const card = f.board.cards.find(item => item.id === cardId)!;
      if (card.revision !== expectedRevision) throw Error('Team data changed. Reload before retrying.');
      return texts ? { workspaceId: scope.workspaceId, projectId: scope.projectId, memberId: scope.expectedMemberId, cardId, revision: card.revision, description: texts[card.title] ?? '' } : null;
    });
    Object.assign(f.remote, { cardBrief });
    const look = (text = asked, more: object = {}) => service.preview({ ...f.scope, question: text, descriptions: true, ...more });
    const send = async (approval: string, more: object = {}) => service.start({ ...f.scope, question: asked, descriptions: true, confirmed: true, approval, ...more });
    f.run.mockResolvedValue({ answer: fromCard, references: [2], proposals: [] });
    return { ...f, texts, cardBrief, look, send };
  }

  it('shows every text before it is sent, sends exactly those and marks the answer', async () => {
    const f = await described();
    const preview = await f.look();
    expect(preview.descriptions).toEqual([{ number: 2, state: 'complete', text: lasts }]);
    expect(f.cardBrief).toHaveBeenCalledExactlyOnceWith({ workspaceId: f.scope.workspaceId, projectId: f.scope.projectId, expectedMemberId: f.scope.memberId, cardId: f.board.cards[1]!.id, expectedRevision: 5 });
    expect(f.run).not.toHaveBeenCalled();
    const reply = await f.send(preview.approval);
    expect(f.run.mock.calls[0]![0].descriptions).toEqual(preview.descriptions);
    expect(reply).toMatchObject({ answer: fromCard, references: [f.board.cards[1]!.id], usesDescriptions: true });
  });

  it('reads nothing unless the person asks for it', async () => {
    const f = await described();
    const preview = await f.preview(asked);
    expect(preview).not.toHaveProperty('descriptions');
    const reply = await service.start({ ...f.scope, question: asked, confirmed: true, approval: preview.approval });
    expect(f.cardBrief).not.toHaveBeenCalled();
    expect(f.run.mock.calls[0]![0]).not.toHaveProperty('descriptions');
    expect(reply).not.toHaveProperty('usesDescriptions');
    // Agreeing to the overview is not agreeing to the texts.
    await expect(f.send((await f.preview(asked)).approval)).rejects.toThrow(errors.changed);
    expect(f.run).toHaveBeenCalledOnce();
    await expect(f.look(asked, { descriptions: 'yes' })).rejects.toThrow(errors.input);
  });

  it('starts with the chosen card and stays within its topic', async () => {
    const f = await described();
    const focus = { cardId: f.board.cards[0]!.id, revision: 4 };
    expect((await f.look(asked, { focus })).descriptions).toEqual([{ number: 1, state: 'complete', text: 'Ein Feld für die Adresse.' }]);
    expect(f.cardBrief).toHaveBeenCalledOnce();
  });

  it('works on with the overview where the team service hands no descriptions over', async () => {
    const f = await described(null);
    const preview = await f.look();
    expect(preview).toMatchObject({ descriptionsUnavailable: true });
    expect(preview).not.toHaveProperty('descriptions');
    f.run.mockResolvedValue({ answer, references: [2], proposals: [], draft: { kind: 'supplement', target: 2, text: 'Hinweis vor Ablauf' } });
    const reply = await f.send(preview.approval);
    expect(reply).not.toHaveProperty('usesDescriptions');
    expect(reply.draft).toMatchObject({ text: 'Hinweis vor Ablauf' });
  });

  it('takes a refusal for a missing service only while the access itself stands', async () => {
    const f = await described();
    f.cardBrief.mockRejectedValue(Error('Team access was revoked or is unavailable.'));
    expect(await f.look()).toMatchObject({ descriptionsUnavailable: true });
    f.cardBrief.mockRejectedValue(Error('Coordinator is unavailable.'));
    await expect(f.look()).rejects.toThrow(errors.unavailable);
    f.cardBrief.mockImplementation(async () => { f.workspace.projects[0]!.canStartAgent = false; throw Error('Team access was revoked or is unavailable.'); });
    await expect(f.look()).rejects.toThrow(errors.denied);
    expect(f.run).not.toHaveBeenCalled();
  });

  it.each([
    ['the account changes', (f: Fixture) => { f.connection.credential = 'y'.repeat(43); }],
    ['the project is paused', (f: Fixture) => {
      store.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)').run(f.scope.projectId, 'Synthetic local project', 'synthetic', stamp);
      store.db.prepare('INSERT INTO project_run_pauses (project_id, requested_at) VALUES (?, ?)').run(f.scope.projectId, stamp);
    }],
  ])('shows nothing when %s while a text is read', async (_name, change) => {
    const f = await described();
    f.cardBrief.mockImplementation(async ({ cardId, expectedMemberId: memberId, ...scope }) => {
      change(f);
      return { ...scope, memberId, cardId, revision: 5, description: lasts };
    });
    await expect(f.look()).rejects.toThrow(errors.denied);
    expect(f.cardBrief).toHaveBeenCalledOnce();
  });

  it('keeps secrets, names and hidden titles on this device', async () => {
    const f = await described({ Sitzungsdauer: 'Alice Example prüft die Sitzungsdauer im Example Project.', Anmeldung: 'Sitzungsdauer mit password=Abcdef1234567890' });
    const preview = await f.look();
    expect(preview.descriptions).toEqual([{ number: 2, state: 'complete', text: '[…] prüft die Sitzungsdauer im […].' }]);
    expect((await f.look('Was gehört zur Anmeldung?')).descriptions).toEqual([{ number: 1, state: 'withheld' }]);
    f.board.cards[1]!.title = 'Sitzungsdauer https://example.test/private';
    f.cardBrief.mockClear();
    expect((await f.look()).descriptions).toEqual([]);
    expect(f.cardBrief).not.toHaveBeenCalled();
    // A hidden card keeps its place in the list, and other spellings of a name are names as well.
    f.board.cards[0]!.title = f.board.cards[1]!.title;
    f.board.cards[1]!.title = 'Sitzungsdauer';
    f.texts!.Sitzungsdauer = 'Ａｌｉｃｅ Example prüft die Sitzungsdauer.';
    expect((await f.look()).descriptions).toEqual([{ number: 2, state: 'complete', text: '[…] prüft die Sitzungsdauer.' }]);
  });

  it('does not call an answer private when no text went along', async () => {
    const f = await described({ Sitzungsdauer: '' });
    const preview = await f.look();
    expect(preview.descriptions).toEqual([{ number: 2, state: 'empty' }]);
    f.run.mockResolvedValue({ answer, references: [2], proposals: [] });
    expect(await f.send(preview.approval)).not.toHaveProperty('usesDescriptions');
  });

  it('drops the answer when a text changes on the way, before or while the agent works', async () => {
    const f = await described();
    const first = await f.look();
    f.texts!.Sitzungsdauer = 'Eine Sitzung endet nach 60 Minuten.';
    await expect(f.send(first.approval)).rejects.toThrow(errors.changed);
    expect(f.run).not.toHaveBeenCalled();
    const second = await f.look();
    f.run.mockImplementation(async () => { f.board.cards[1]!.revision++; return { answer: fromCard, references: [2], proposals: [] }; });
    await expect(f.send(second.approval)).rejects.toThrow(errors.changed);
    f.cardBrief.mockRejectedValue(Error('Team data changed. Reload before retrying.'));
    await expect(f.look()).rejects.toThrow(errors.changed);
  });

  it('offers no draft for shared cards from a protected text', async () => {
    const f = await described();
    const { approval } = await f.look();
    f.run.mockResolvedValue({ answer: fromCard, references: [2], proposals: [], draft: { kind: 'supplement', target: 2, text: 'Ende nach 30 Minuten' } });
    await expect(f.send(approval)).rejects.toThrow(errors.invalidAnswer);
  });

  it('never adds them to the report about a single run or to the open question of an agent', async () => {
    const f = await described();
    const focus = { cardId: f.board.cards[0]!.id, revision: 4 };
    await expect(f.look(asked, { focus, runId: randomUUID() })).rejects.toThrow(errors.input);
    const ref = { groupId: randomUUID(), revision: 1, questionId: randomUUID(), runId: randomUUID(), cardId: focus.cardId, cardRevision: 4, createdAt: stamp };
    await expect(f.look(asked, { focus, agentQuestion: { ref, topic: 'coordination', includeText: false } })).rejects.toThrow(errors.input);
    expect(f.cardBrief).not.toHaveBeenCalled();
  });

  it('gives a specialist only what it got before', async () => {
    const f = await described({ Sitzungsdauer: lasts, Shop: 'Der Shop braucht eine Tastaturbedienung mit 12 Tasten.' });
    store.saveAgent({ ...f.agent, id: undefined, role: 'design', name: 'Design' });
    f.board.cards[1]!.title = 'Shop';
    const text = 'Wie lässt sich die Tastaturbedienung im Shop prüfen?';
    const preview = await f.look(text);
    expect(preview.descriptions).toHaveLength(1);
    f.run.mockResolvedValue({ answer: 'Laut Karte gibt es 12 Tasten.', references: [2], proposals: [] });
    await f.send(preview.approval, { question: text, specialistApprovals: [preview.specialists![0]!.approval] });
    expect(f.review).toHaveBeenCalledOnce();
    expect(JSON.stringify(f.review.mock.calls[0])).not.toContain('12 Tasten');
  });
});

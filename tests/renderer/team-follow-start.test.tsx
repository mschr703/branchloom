// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamFollowNotice, TeamFollowStart } from '../../src/renderer/components/TeamFollowStart';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import { memberAgentPreferenceKey } from '../../src/renderer/member-agent-preference';
import type { FollowActivity, FollowConsent, FollowView } from '../../src/shared/team-follow';
import type { FollowStatus } from '../../src/shared/team-follow-start';
import { TEAM_RUN_WAITING } from '../../src/shared/team-run-gate';
import type { AgentPreset } from '../../src/shared/types';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: () => null }));
vi.mock('../../src/renderer/components/TeamCoordinationPanel', () => ({ TeamCoordinationPanel: () => null }));
vi.mock('../../src/renderer/components/TeamJointResults', () => ({ TeamJointResults: () => null }));

type Props = ComponentProps<typeof TeamFollowStart>;
type Card = Props['card'];
const project = { workspaceId: 'ws', projectId: 'project', memberId: 'member' };
const scope = { ...project, cardId: 'shop' };
const serverTime = '2026-03-01T10:00:00.000Z';
const profile: AgentPreset = { enabled: true, id: 'one', name: 'Local developer', kind: 'codex',
  command: 'codex', args: [], model: 'codex-default' };
const source: Card = { id: 'inventory', title: 'Inventar', columnId: 'now', priority: 'none', runningSince: null,
  revision: 3, assigneeMemberId: null, plannedDueDate: null, completedAt: null, planningArea: null, nextStep: null,
  coordination: { id: 'group', openQuestions: 0 }, memberRun: { runId: 'source-run', actorId: 'someone',
    actorName: 'Member', state: 'running', updatedAt: serverTime, stopRequestedAt: null } };
const card: Card = { ...source, id: scope.cardId, title: 'Laden', memberRun: null, revision: 7,
  runGate: { cardId: scope.cardId, canStart: false, dependencies: [
    { source: 'manual', prerequisiteCardId: source.id, detail: TEAM_RUN_WAITING.active, status: 'blocked', runId: null },
  ] } };
const status: FollowStatus = { ...scope, sourceId: source.memberRun!.runId, sourceRevision: source.revision,
  sourceCardId: source.id, cardRevision: card.revision, baseCommit: 'a'.repeat(40), baseRevision: 2,
  seal: 'approved-input', phase: 'available', groupId: 'group', revision: 4, mine: true, canStop: false,
  permitId: null, runId: null, expiresAt: null, serverTime };
const waiting: FollowStatus = { ...status, permitId: 'permit', canStop: true, phase: 'waiting',
  expiresAt: '2026-03-01T10:04:30.000Z' };
const local: FollowActivity = { ...scope, permitId: 'permit', phase: 'waiting', expiresAt: '2026-03-01T11:04:30.000Z' };
const props: Props = { ...project, card, cards: [source, card], profile, hasCheckout: true,
  offline: false, paused: false, modelOverride: '' };
const time = (stamp: string) => new Date(stamp).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.removeItem(memberAgentPreferenceKey(scope.workspaceId, scope.projectId, scope.memberId));
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const element = (selector: string) => host.querySelector<HTMLElement>(selector);
const click = (selector: string) => act(async () => element(selector)!.click());
const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(5000); });
const render = (overrides: Partial<Props> = {}) => act(async () => root.render(<TeamFollowStart {...props} {...overrides} />));
const authorize = '.team-follow-authorize', stop = '.team-follow-stop';
function install() {
  const api = {
    teamFollowView: vi.fn(async (): Promise<FollowView> => ({ status, local: null })),
    teamFollowActivity: vi.fn(async (): Promise<FollowActivity | null> => null),
    startTeamFollow: vi.fn(async (_input: FollowConsent): Promise<FollowView> => ({ status: waiting, local })),
    stopTeamFollow: vi.fn(async () => true),
  };
  vi.stubGlobal('studio', api);
  return api;
}

it('offers one scoped launch only after showing the exact pair, local cost, profile, model, base and deadline', async () => {
  const api = install();
  const selected = { ...profile, command: 'C:/Apps/Codex/codex.cmd', args: ['--skip-git-repo-check'] };
  await render({ profile: selected, modelOverride: '  codex-chosen ' });
  expect(api.teamFollowView).toHaveBeenCalledWith(scope);
  expect(host.querySelector('details')?.open).toBe(false);
  await click('summary');
  const select = host.querySelector('select')!;
  expect([...select.options].map(opt => opt.value)).toEqual(['5', '15', '30']);
  expect(select.value).toBe('5');
  await act(async () => {
    select.value = '15';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  for (const text of ['Inventar', 'Laden', 'Übergabenotiz', 'Absprache', 'Local developer', 'codex-chosen',
    'aaaaaaaaaaaa', 'Warten und Lauf', time('2026-03-01T10:15:00.000Z'), 'Kontingent', 'Kosten', 'keinen Commit',
    'übernimmt keine Dateien', 'Neustart']) expect(host.textContent).toContain(text);
  expect(host.textContent).not.toContain('C:/Apps');
  expect(api.startTeamFollow).not.toHaveBeenCalled();
  await act(async () => { element(authorize)!.click(); element(authorize)!.click(); });
  expect(api.startTeamFollow).toHaveBeenCalledExactlyOnceWith({ ...scope, profile: selected, model: 'codex-chosen',
    minutes: 15, confirmed: true, sourceId: status.sourceId, seal: status.seal });
  expect(host.textContent).toContain('Wartet auf Übergabe');
  expect(host.textContent).toContain('noch bis zu 5 Min.');
  expect(host.querySelector('time')?.dateTime).toBe(waiting.expiresAt);
  expect(element(authorize)).toBeNull();
});

it('closes the preview when profile, model or approved contract changes before consent', async () => {
  const api = install();
  const next = { ...profile, id: 'two', name: 'Current profile', model: null };
  await render();
  await click('summary');
  await render({ profile: next });
  expect(host.querySelector('details')?.open).toBe(false);
  await click('summary');
  await render({ profile: next, modelOverride: 'other' });
  expect(host.querySelector('details')?.open).toBe(false);
  await click('summary');
  api.teamFollowView.mockResolvedValue({ status: { ...status, revision: 5, seal: 'updated' }, local: null });
  await poll();
  expect(host.querySelector('details')?.open).toBe(false);
  await render({ profile: next });
  await click('summary');
  expect(host.textContent).toContain('CLI-Standard');
  await click(authorize);
  expect(api.startTeamFollow).toHaveBeenCalledExactlyOnceWith({ ...scope, profile: next, confirmed: true,
    sourceId: status.sourceId, seal: 'updated', minutes: 5 });
});

it('does not request a permit without exactly one loaded predecessor and a shared agreement', async () => {
  vi.stubGlobal('studio', {});
  await render();
  expect(host.textContent).toBe('');
  const api = install();
  for (const overrides of [{ card: { ...card, runGate: undefined } }, { card: { ...card, coordination: undefined } },
    { card: { ...card, runGate: { ...card.runGate!, dependencies: [...card.runGate!.dependencies, ...card.runGate!.dependencies] } } },
    { cards: [card] }, { cards: [{ ...source, coordination: { id: 'other', openQuestions: 0 } }, card] }]) {
    await render(overrides);
    expect(host.textContent).toBe('');
  }
  expect(api.teamFollowView).not.toHaveBeenCalled();
});

it('blocks stale, paused, already running, unassigned-to-me and non-standard starts', async () => {
  const api = install();
  const invalid: Partial<Props>[] = [{ paused: true }, { hasCheckout: false }, { profile: undefined }, { canStartAgent: false },
    { modelOverride: '--unsafe' }, { profile: { ...profile, enabled: false } }, { profile: { ...profile, kind: 'custom' } },
    { profile: { ...profile, args: ['--custom'] } }, { profile: { ...profile, command: 'custom-wrapper' } },
    { card: { ...card, revision: 99 } }, { card: { ...card, assigneeMemberId: 'other' } },
    { card: { ...card, memberRun: source.memberRun } }, { cards: [card, { ...source, memberRun: null }] },
    { cards: [card, { ...source, memberRun: { ...source.memberRun!, state: 'reserved' } }] },
    { cards: [card, { ...source, memberRun: { ...source.memberRun!, stopRequestedAt: serverTime } }] }];
  for (const overrides of invalid) {
    await render(overrides);
    expect(element(authorize)).toBeNull();
  }
  await render();
  const stale: Partial<FollowStatus>[] = [{ memberId: 'other' }, { projectId: 'other' }, { workspaceId: 'other' },
    { cardId: 'other' }, { sourceId: 'previous' }, { sourceCardId: 'other' }, { groupId: 'other' }, { mine: false },
    { cardRevision: 0 }, { sourceRevision: 0 }, { phase: 'expired' }, { phase: 'stale' }];
  for (const patch of stale) {
    api.teamFollowView.mockResolvedValue({ status: { ...status, ...patch }, local: null });
    await poll();
    expect(element(authorize)).toBeNull();
  }
  expect(api.startTeamFollow).not.toHaveBeenCalled();
});

it('stops locally even if the drawer first opens offline and does not infer a successful stop', async () => {
  const api = install();
  api.teamFollowActivity.mockResolvedValue(local);
  api.stopTeamFollow.mockResolvedValueOnce(false);
  await render({ offline: true, paused: true, hasCheckout: false, profile: undefined });
  expect(api.teamFollowActivity).toHaveBeenCalledWith(project);
  expect(api.teamFollowView).not.toHaveBeenCalled();
  await click(stop);
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Stopp ist nicht bestätigt');
  expect(host.textContent).not.toContain('Lokal gestoppt');
  await click(stop);
  expect(api.stopTeamFollow).toHaveBeenCalledWith({ ...scope, permitId: local.permitId });
  expect(host.textContent).toContain('Stopp angefordert');
  api.teamFollowActivity.mockResolvedValue({ ...local, phase: 'stopped' });
  await poll();
  expect(host.textContent).toContain('Lokal gestoppt');
  expect(element(stop)).toBeNull();
});

it('shows a remote stop only with permission and falls back to the local activity on a server error', async () => {
  const api = install();
  api.teamFollowView.mockResolvedValue({ status: { ...waiting, mine: false, canStop: false }, local: null });
  await render();
  expect(element(stop)).toBeNull();
  api.teamFollowView.mockResolvedValue({ status: { ...waiting, mine: false }, local: null });
  await poll();
  await click(stop);
  expect(api.stopTeamFollow).toHaveBeenCalledExactlyOnceWith({ ...scope, permitId: waiting.permitId });
  api.teamFollowView.mockRejectedValue(new Error('Private path'));
  api.teamFollowActivity.mockResolvedValue({ ...local, permitId: 'local-only', phase: 'running' });
  await poll();
  expect(host.textContent).not.toContain('Private');
  expect(host.textContent).toContain('Serverstand unbestätigt');
  await click(stop);
  expect(api.stopTeamFollow).toHaveBeenLastCalledWith({ ...scope, permitId: 'local-only' });
});

it('explains pending discussion only for the matching live follow run and clears it on resolution', async () => {
  const api = install();
  const running: FollowActivity = { ...local, runId: 'job', phase: 'running' };
  const current: FollowStatus = { ...waiting, phase: 'running', runId: 'job' };
  const hint = () => element('.team-follow-active .team-follow-discussion');
  api.teamFollowView.mockResolvedValue({ status: { ...current, runId: 'old', discussionPending: true }, local: running });
  await render();
  expect(hint()).toBeNull();
  api.teamFollowView.mockResolvedValue({ status: { ...current, discussionPending: true }, local: running });
  await poll();
  expect(hint()?.textContent).toContain('alle Fragen beantwortet');
  expect(hint()?.textContent).toContain('Antworten auf seine eigenen Fragen abrufen');
  expect(element(stop)).not.toBeNull();
  api.teamFollowView.mockResolvedValue({ status: current, local: running });
  await poll();
  expect(hint()).toBeNull();
  expect(api.startTeamFollow).not.toHaveBeenCalled();
});

it('distinguishes a server-only permit after restart from a running device or a confirmed exit', async () => {
  const api = install();
  api.teamFollowView.mockResolvedValue({ status: waiting, local: null });
  await render();
  expect(host.textContent).toContain('Nur am Server freigegeben');
  expect(host.textContent).toContain('Dieses Gerät wartet nicht mehr');
  expect(host.textContent).not.toContain('Wartet auf Übergabe');
  expect(element(stop)?.textContent).toContain('Freigabe aufheben');
  api.teamFollowView.mockResolvedValue({ status: { ...waiting, phase: 'running', runId: 'job' }, local: null });
  await poll();
  expect(host.textContent).toContain('auf diesem Gerät unbestätigt');
  api.teamFollowView.mockResolvedValue({ status: { ...waiting, phase: 'stopped', mine: false,
    canStop: false, runId: 'job' }, local: null });
  await poll();
  expect(host.textContent).toContain('Freigabe aufgehoben');
  expect(host.textContent).toContain('Abschluss des Laufs ist noch nicht bestätigt');
  expect(host.textContent).not.toContain('Gestoppt');
  expect(element(stop)).toBeNull();
  expect(api.startTeamFollow).not.toHaveBeenCalled();
});

it('never retries an uncertain permit after polling, reconnect or reopening', async () => {
  const api = install();
  api.startTeamFollow.mockRejectedValue(new Error('Private path'));
  await render();
  await click('summary');
  await click(authorize);
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Freigabe unbestätigt');
  expect(host.textContent).not.toContain('Private');
  await poll();
  await render({ offline: true });
  await render();
  expect(element(authorize)).toBeNull();
  await render({ cards: [] });
  await render();
  expect(api.startTeamFollow).toHaveBeenCalledTimes(1);
});

it('ignores a delayed server response after going offline and keeps the local stop usable', async () => {
  const api = install();
  let release!: (view: FollowView) => void;
  api.teamFollowView.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  api.teamFollowActivity.mockResolvedValue(local);
  await render();
  await render({ offline: true });
  await act(async () => release({ status, local: null }));
  expect(element(authorize)).toBeNull();
  await click(stop);
  expect(api.stopTeamFollow).toHaveBeenCalledExactlyOnceWith({ ...scope, permitId: local.permitId });
});

it('shares device transitions in both directions and rejects a delayed waiting snapshot without extra polls', async () => {
  const api = install();
  const running: FollowActivity = { ...local, phase: 'running', runId: 'job' };
  let release!: (view: FollowView) => void;
  api.teamFollowActivity.mockResolvedValueOnce(local).mockResolvedValue(running);
  api.teamFollowView.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockResolvedValue({ status: waiting, local: { ...running, phase: 'reporting' } });
  await act(async () => root.render(<>
    <TeamFollowNotice {...project} onOpenCard={vi.fn()} />
    <TeamFollowStart {...props} />
  </>));
  const both = (label: string) => {
    expect(element('.team-follow-notice')?.textContent).toContain(label);
    expect(element('.team-follow-active')?.textContent).toContain(label);
  };
  both('Wartet auf Übergabe');
  await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
  both('Läuft auf diesem Gerät');
  await act(async () => release({ status: waiting, local }));
  both('Läuft auf diesem Gerät');
  await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
  both('Abschluss wird gemeldet');
  expect(api.teamFollowActivity).toHaveBeenCalledTimes(3);
  expect(api.teamFollowView).toHaveBeenCalledTimes(2);
  expect(api.startTeamFollow).not.toHaveBeenCalled();
});

it('rechecks a matching new board run once and never infers local work from the board alone', async () => {
  const api = install();
  const show = (next: Card) => act(async () => root.render(
    <TeamFollowNotice {...project} cards={[next]} onOpenCard={vi.fn()} />));
  api.teamFollowActivity.mockResolvedValue(local);
  await show(card);
  await show({ ...card, memberRun: source.memberRun });
  expect(api.teamFollowActivity).toHaveBeenCalledTimes(1);
  const mine = { ...source.memberRun!, actorId: project.memberId, runId: 'job' };
  await show({ ...card, memberRun: mine });
  await show({ ...card, memberRun: { ...mine, updatedAt: '2026-03-01T10:00:01.000Z' } });
  expect(api.teamFollowActivity).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain('Wartet auf Übergabe');
  expect(host.textContent).not.toContain('Läuft auf diesem Gerät');
  api.teamFollowActivity.mockResolvedValue({ ...local, phase: 'running', runId: mine.runId });
  await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
  expect(host.textContent).toContain('Läuft auf diesem Gerät');
  expect(api.teamFollowActivity).toHaveBeenCalledTimes(3);
  expect(api.teamFollowView).not.toHaveBeenCalled();
});

it('does not clear another card’s local notice when the open card has no device activity', async () => {
  const api = install();
  api.teamFollowActivity.mockResolvedValue({ ...local, cardId: 'another' });
  await act(async () => root.render(<>
    <TeamFollowNotice {...project} onOpenCard={vi.fn()} />
    <TeamFollowStart {...props} />
  </>));
  await poll();
  expect(element('.team-follow-notice')?.textContent).toContain('Karte #anothe');
  expect(element('.team-follow-active')).toBeNull();
  expect(element('.team-follow-start summary')?.textContent).toContain('Aus');
});

it('shows active device work outside the drawer, opens its card and drops stale or terminal activity', async () => {
  const api = install();
  const onOpenCard = vi.fn();
  const notice = (memberId = scope.memberId) => act(async () => root.render(
    <TeamFollowNotice {...project} memberId={memberId} onOpenCard={onOpenCard} />));
  api.teamFollowActivity.mockResolvedValue(local);
  await notice();
  expect(element('.team-follow-notice')?.textContent).toContain('Wartet auf Übergabe');
  expect(element('.team-follow-open')?.textContent).toContain('Karte #shop');
  await click('.team-follow-open');
  expect(onOpenCard).toHaveBeenCalledWith(scope.cardId);
  api.teamFollowActivity.mockResolvedValue({ ...local, phase: 'running', runId: 'new-run' });
  await poll();
  expect(host.textContent).toContain('Läuft auf diesem Gerät');
  await click(stop);
  expect(api.stopTeamFollow).toHaveBeenCalledWith({ ...scope, permitId: local.permitId });
  await notice('other');
  expect(host.textContent).toBe('');
  await notice();
  api.teamFollowActivity.mockResolvedValue({ ...local, phase: 'succeeded' });
  await poll();
  expect(host.textContent).toBe('');
  expect(api.teamFollowView).not.toHaveBeenCalled();
  expect(api.startTeamFollow).not.toHaveBeenCalled();
});

it.each([true, false])('keeps the real board controls scoped to the start permission, canStartAgent = %s', async canStartAgent => {
  const api = install();
  const board = { projectName: 'Catalog', observedAt: serverTime, queueState: 'off', projectPauseState: 'active',
    truncated: false, columns: [{ id: card.columnId, name: 'Executing', startsAgent: false }], recentMemberRuns: [], cards: props.cards };
  const member = { id: scope.memberId, displayName: 'Member', role: canStartAgent ? 'developer' : 'admin', roleRevision: 0,
    projectAccess: 'edit', canEditDraft: false, canManageTask: !canStartAgent, canStartAgent };
  const rights = { id: scope.projectId, name: board.projectName, canEditDraft: false, canStartAgent,
    canManageTask: !canStartAgent, canAcceptPlan: !canStartAgent, canProposePlan: false, canShareResult: false };
  if (!canStartAgent) api.teamFollowView.mockResolvedValue({ status: { ...waiting, mine: false, canStop: true }, local: null });
  const startTeamMemberAgent = vi.fn();
  Object.assign(api, {
    startTeamMemberAgent, agents: async () => [profile], teamBoard: async () => board,
    locateAgents: async () => [{ profileId: profile.id, kind: profile.kind, command: profile.command,
      available: true, status: 'found', version: null }],
    teamWorkspace: async () => ({ member, workspaceName: 'Team', projects: [rights] }),
    teamProjectMembers: async () => [member], teamProjectPresence: async () => [], teamCardPlanningRequests: async () => [],
    teamWhiteboard: async () => ({ projectId: scope.projectId, revision: 0, nodes: [], edges: [] }),
    teamMemberRunEvents: async () => ({ events: [], hasMore: false }), teamMemberRunForCard: async () => null,
    pendingTeamCardCreate: async () => null,
    pendingTeamMemberReportForCard: async () => null, localTeamMemberActivity: async () => ({}),
    onTeamMemberWorkerEvent: () => () => undefined,
    teamAgentSetup: async () => ({ kind: 'commit', revision: 2, commit: status.baseCommit,
      localCommit: status.baseCommit, canManage: false, checkoutPath: 'synthetic', ready: true }),
  });
  await act(async () => root.render(<RemoteTeamBoardView workspaceId={project.workspaceId} projectId={project.projectId}
    projectName={board.projectName} onTeam={vi.fn()} />));
  await click('[data-card-id="shop"] .task-card');
  if (!canStartAgent) {
    expect(element('.remote-member-worker-actions')).toBeNull();
    expect(element(authorize)).toBeNull();
    expect(element('.team-follow-active')?.textContent).toContain('Anderes Gerät');
    await click(stop);
    expect(api.stopTeamFollow).toHaveBeenCalledExactlyOnceWith({ ...scope, permitId: waiting.permitId });
    expect(api.startTeamFollow).not.toHaveBeenCalled();
    expect(startTeamMemberAgent).not.toHaveBeenCalled();
    return;
  }
  const select = host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select')!;
  expect(select.value).toBe('');
  expect(element(authorize)).toBeNull();
  expect(api.startTeamFollow).not.toHaveBeenCalled();
  await act(async () => {
    select.value = profile.id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(select.value).toBe(profile.id);
  const order = [...host.querySelectorAll('.remote-member-worker-agent, .team-follow-start, .remote-member-worker-actions')];
  expect(order.map(node => node.className)).toEqual(['remote-member-worker-agent', 'team-follow-start', 'remote-member-worker-actions']);
  expect(host.querySelector<HTMLButtonElement>('.remote-member-worker-actions button')?.disabled).toBe(true);
  expect(element('.team-follow-notice')).toBeNull();
  api.teamFollowActivity.mockResolvedValue(local);
  await click('.team-follow-start summary');
  await click(authorize);
  expect(api.startTeamFollow).toHaveBeenCalledTimes(1);
  expect(startTeamMemberAgent).not.toHaveBeenCalled();
  expect(element('.team-follow-notice')?.textContent).toContain('Wartet auf Übergabe');
  expect(element('.team-follow-open')?.textContent).toContain(card.title);
  await click('.team-follow-notice .team-follow-stop');
  expect(api.stopTeamFollow).toHaveBeenCalledExactlyOnceWith({ ...scope, permitId: local.permitId });
});

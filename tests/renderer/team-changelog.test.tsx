// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamChangelogView, type TeamHistoryProps } from '../../src/renderer/components/TeamChangelogView';
import { TeamMilestonesView } from '../../src/renderer/components/TeamMilestonesView';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const scope = { projectId: 'project', workspaceId: 'workspace', expectedMemberId: 'member' };
const at = (hours: number) => new Date(Date.parse('2026-03-10T12:00:00Z') + hours * 3_600_000).toISOString();
const workspace = {
  member: { id: scope.expectedMemberId, workspaceId: scope.workspaceId, revokedAt: null },
  projects: [{ id: scope.projectId, canStartAgent: false }],
};
const cards = ['a00111aa', 'a00111bb'].map((id, i) => ({
  id, title: i ? 'Import' : 'Archiv', revision: 1, memberRun: null,
  coordination: { id: 'group', reportSharedAt: at(-3), openQuestions: 0 },
}));
const runs = cards.map(({ id }, index) => ({
  cardId: id, runId: 'origin-' + index, actorId: index ? 'other' : 'member',
  actorName: index ? 'Team B' : 'Team A', state: 'succeeded', exitCode: 0, updatedAt: at(-5),
}));
const board = { cards, observedAt: at(0), recentMemberRuns: runs, truncated: false };
const group = {
  groupId: 'group', revision: 7, locked: false, stale: false, state: 'passed',
  cardIds: cards.map(card => card.id), expectedCards: Object.fromEntries(cards.map(card => [card.id, 1])),
  runs: runs.map(({ cardId, runId }) => ({ cardId, runId, state: 'finished' })),
  combinedTest: { state: 'passed', head: 'a'.repeat(40), at: at(-4) },
};
const evidence = {
  workspaceId: scope.workspaceId, projectId: scope.projectId, memberId: scope.expectedMemberId,
  groupId: group.groupId, revision: group.revision, baseCommit: 'c'.repeat(40), fingerprint: 'd'.repeat(64),
  parts: runs.map(({ cardId, runId, actorId }) => ({ cardId, runId, actorId, sharedAt: at(-4) })),
  report: { sharedAt: at(-3), outcome: 'assembled', commit: 'a'.repeat(40) },
};
const receipt = {
  revision: 6, adoptedAt: at(-36), commit: 'b'.repeat(64), groupId: 'earlier', groupRevision: 4,
  sources: cards.map(({ id }, index) => ({ cardId: id, runId: 'past-' + index })),
};
const bases = { projectId: scope.projectId, entries: [receipt], truncated: false };
const setup = { kind: 'commit', revision: 9, commit: 'e'.repeat(40), checkoutPath: null, localCommit: null, ready: false };
const preview = {
  cardId: cards[0]!.id, runId: runs[0]!.runId, branch: 'branchloom/member-origin-0',
  headCommit: 'f'.repeat(40), baseCommit: 'c'.repeat(40), commitCount: 1,
  commits: [{ hash: 'f'.repeat(40), subject: 'Format anpassen' }],
  changedPaths: ['src/format.ts'], eligibleForContentReview: true,
};
function studio(canStartAgent = false) {
  return {
    teamWorkspace: vi.fn().mockResolvedValue({ ...workspace, projects: [{ id: scope.projectId, canStartAgent }] }),
    teamBoard: vi.fn().mockResolvedValue(board),
    teamManagerCoordination: vi.fn().mockResolvedValue({ ...scope, groups: [group], proposals: [], truncated: false }),
    teamJointOverview: vi.fn().mockResolvedValue(evidence),
    reviewBaseHistory: vi.fn().mockResolvedValue(bases),
    teamAgentSetup: vi.fn().mockResolvedValue(setup),
    previewTeamMemberResult: vi.fn().mockResolvedValue(preview),
    sendTeamMemberResultShare: vi.fn(), prepareTeamMemberResultShare: vi.fn(),
    projectChangelog: vi.fn(), integrationQueue: vi.fn(), hostedTeamMemberReceipts: vi.fn(),
    useLocalReviewBase: vi.fn(), publishTeamAgentBase: vi.fn(),
    listMilestones: vi.fn(), checkoutMilestone: vi.fn(), compareMilestone: vi.fn(),
  };
}

const node = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const click = (selector: string) => act(async () => { node(selector).click(); });
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-commit]')];
const text = () => document.body.textContent ?? '';
const refresh = () => click('[aria-label="Aktualisieren"]');
const search = (value: string) => act(() => {
  const input = node('input[type=search]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});

async function mount(api = studio(), options: Partial<TeamHistoryProps> = {}, View = TeamChangelogView) {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const dialog = HTMLDialogElement.prototype;
  const methods = (['showModal', 'close'] as const).map(name => {
    const descriptor = Object.getOwnPropertyDescriptor(dialog, name);
    Object.defineProperty(dialog, name, { configurable: true, value: () => {} });
    return () => descriptor ? Object.defineProperty(dialog, name, descriptor) : Reflect.deleteProperty(dialog, name);
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onOpenCard = vi.fn();
  const render = (next: Partial<TeamHistoryProps> = {}) => act(async () => {
    root.render(<View {...scope} onOpenCard={onOpenCard} {...options} {...next} />);
  });
  onTestFinished(() => {
    act(() => root.unmount());
    methods.forEach(restore => restore());
    host.remove();
    vi.useRealTimers(); vi.unstubAllGlobals();
  });
  await render();
  return { api, render, onOpenCard };
}

it('filters team history by recorded source cards without reading local milestones', async () => {
  const { api, render } = await mount(studio(), { cardId: 'different-card' });
  expect(rows()).toEqual([]);
  await render({ cardId: cards[0]!.id });
  expect(rows()).toHaveLength(3);
  expect(api.listMilestones).not.toHaveBeenCalled();
  expect(api.projectChangelog).not.toHaveBeenCalled();
});

it('reads distinct Git evidence and links only the matching source runs without a local checkout', async () => {
  const { api, onOpenCard } = await mount();
  expect(node('h2').textContent).toBe('Verlauf');
  for (const call of [api.teamBoard, api.reviewBaseHistory, api.teamManagerCoordination]) expect(call).toHaveBeenCalledWith(scope);
  expect(api.teamJointOverview).toHaveBeenCalledWith({ workspaceId: 'workspace', projectId: 'project',
    memberId: 'member', groupId: 'group', revision: 7 });
  expect(rows().map(row => row.dataset.commit)).toEqual([evidence.report.commit, group.combinedTest.head, receipt.commit]);
  expect(text()).toContain('Vom Owner geteilter Prüfbericht');
  expect(text()).toContain('Gemeinsamer npm-Test bestanden');
  expect(text()).toContain('Basisrevision 6');
  expect(text()).not.toMatch(/Git-Autor|Gepusht|Aktuelle Teambasis|Eigene Läufe/);
  for (const call of [api.teamAgentSetup, api.projectChangelog, api.integrationQueue, api.hostedTeamMemberReceipts,
    api.previewTeamMemberResult]) expect(call).not.toHaveBeenCalled();
  await click('[data-commit]');
  expect(node('dialog').textContent).toContain(evidence.baseCommit);
  expect(node('dialog').textContent).toContain(evidence.report.commit);
  expect(node('dialog').textContent).toContain('Lauf origin-0 von Team A');
  expect(node('dialog').textContent).toContain('keine Übernahme');
  expect(document.activeElement).toBe(node('dialog h3'));
  expect(node('dialog').textContent).toContain('#a00111a');
  await click('dialog .cl-link');
  expect(onOpenCard).toHaveBeenCalledWith(cards[0]!.id);
  expect(node('dialog')).toBeNull();
  await click('[data-commit="' + receipt.commit + '"]');
  expect(node('dialog').textContent).toContain('Lauf past-0');
  expect(node('dialog').textContent).not.toContain('Team A');
});

it('keeps the owner’s checks on their exact report, independently of a passing npm test at the same commit', async () => {
  const api = studio();
  const status = { revision: 3, sharedAt: at(-1), summary: {
    manual: null, route: { checkedAt: at(-2), desktop: { passed: 2, failed: 0, open: 0 }, mobile: { passed: 1, failed: 1, open: 0 } },
  } };
  api.teamJointOverview.mockResolvedValue({ ...evidence, checkStatus: status });
  await mount(api);
  search('Mobil');
  expect(rows()).toHaveLength(1);
  expect(rows()[0]!.textContent).toContain('Abweichung');
  search('');
  await act(async () => rows()[1]!.click());
  expect(node('dialog .joint-check-summary')).toBeNull();
  await act(async () => rows()[0]!.click());
  expect(node('dialog .joint-check-summary').textContent).toContain('1 abweichend');
  expect(node('dialog .joint-check-summary button')).toBeNull();
  expect(node('dialog .joint-check-summary code').title).toBe(evidence.report.commit);
  api.teamJointOverview.mockResolvedValue({ ...evidence, checkStatus: { revision: 4, sharedAt: null, summary: null } });
  await refresh();
  expect(node('dialog .joint-check-summary')).toBeNull();
  expect(node('dialog').textContent).toContain(evidence.report.commit);
  expect(text()).not.toContain('Abweichung');
  api.teamJointOverview.mockResolvedValue({ ...evidence, fingerprint: 'f'.repeat(64), checkStatus: status });
  await refresh();
  expect(node('dialog')).toBeNull();
  for (const call of [api.teamAgentSetup, api.prepareTeamMemberResultShare, api.previewTeamMemberResult,
    api.sendTeamMemberResultShare]) expect(call).not.toHaveBeenCalled();
});

it('expires a stalled check and never restores a stale summary from an older poll', async () => {
  const api = studio();
  const shared = { ...evidence, checkStatus: { revision: 1, sharedAt: at(-1), summary: {
    manual: { checkedAt: at(-2), counts: { passed: 0, failed: 1, open: 0 } }, route: null,
  } } };
  let answer!: (result: typeof shared) => void;
  api.teamJointOverview.mockResolvedValue(evidence).mockResolvedValueOnce(shared)
    .mockReturnValueOnce(new Promise(done => { answer = done; }));
  await mount(api);
  await click('[data-commit]');
  expect(text()).toContain('Abweichung');
  await act(async () => { await vi.advanceTimersByTimeAsync(45_001); });
  expect(node('dialog')).toBeNull();
  expect(text()).not.toContain('Abweichung');
  await refresh();
  expect(rows()).toHaveLength(3);
  await act(async () => answer(shared));
  expect(text()).not.toContain('Abweichung');
});

it('searches all sources by full hash, card and participant and filters on the team clock', async () => {
  await mount();
  for (const query of ['#a00111b', 'Import']) { search(query); expect(rows()).toHaveLength(3); }
  search('TEAM A');
  expect(rows()).toHaveLength(2);
  search(receipt.commit.toUpperCase());
  expect(rows()).toHaveLength(1);
  const select = node('select') as HTMLSelectElement;
  act(() => { select.value = '24'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(rows()).toHaveLength(0);
  expect(text()).toContain('Keine passenden Git-Stände');
  search('');
  expect(rows()).toHaveLength(2);
});

it('drops missing, unrelated and future evidence even when a board hint or current base remains', async () => {
  const { api } = await mount(studio(true));
  expect(text()).toContain('Aktuelle Teambasis · Revision 9');
  expect(text()).toContain(setup.commit);
  api.teamJointOverview.mockResolvedValue({ ...evidence, memberId: 'someone-else' });
  api.reviewBaseHistory.mockResolvedValue({ ...bases, entries: [{ ...receipt, adoptedAt: at(1) }] });
  await refresh();
  expect(rows().map(row => row.dataset.commit)).toEqual([group.combinedTest.head]);
  expect(text()).toContain('Ausschnitt ist begrenzt');
  api.teamBoard.mockResolvedValue({ ...board, cards: [cards[0]], recentMemberRuns: [] });
  api.reviewBaseHistory.mockResolvedValue(bases);
  await refresh();
  expect(rows()).toHaveLength(0);
  expect(text()).not.toMatch(/Import|übernommen$|Basisrevision 6|Eigene Läufe/);
  expect(text()).toContain('Hier erscheinen');
  expect(api.teamJointOverview).toHaveBeenCalledTimes(2);
});

it('retains independently confirmed sources on a missing endpoint and clears open details on denial', async () => {
  const { api } = await mount();
  api.reviewBaseHistory.mockRejectedValueOnce(Error('HTTP 404 · hidden information'));
  await refresh();
  expect(text()).toContain('Übernahmen konnten nicht geladen');
  expect(text()).not.toMatch(/hidden information|Basisrevision 6/);
  await click('[data-commit]');
  api.teamJointOverview.mockRejectedValueOnce(Error('Team action is not permitted for this project.'));
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(node('dialog')).toBeNull();
  expect(text()).toContain('Projektzugriff nicht bestätigt');
  expect(text()).not.toMatch(/Archiv|Basisrevision|Team A|aaaaaaa/);
});

it('pins the authenticated account and ignores late replies from another workspace or project', async () => {
  let resolve!: (value: typeof bases) => void;
  const api = studio();
  api.reviewBaseHistory.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const { render } = await mount(api, { expectedMemberId: undefined });
  await render({ workspaceId: 'different' });
  await act(async () => resolve(bases));
  expect(text()).toContain('Projektzugriff nicht bestätigt');
  expect(rows()).toHaveLength(0);
  await render();
  expect(rows()).toHaveLength(3);
  api.teamWorkspace.mockResolvedValue({ ...workspace, member: { ...workspace.member, id: 'other' } });
  await refresh();
  expect(rows()).toHaveLength(0);
  await render({ projectId: 'absent' });
  expect(api.teamBoard).toHaveBeenCalledTimes(2);
});

it('only inspects the signed-in member’s successful run after a click and never prepares or sends a transfer', async () => {
  const { api } = await mount(studio(true));
  expect(api.previewTeamMemberResult).not.toHaveBeenCalled();
  expect(document.querySelectorAll('.cl-event-row')).toHaveLength(1);
  await click('.cl-event-row');
  expect(api.previewTeamMemberResult).toHaveBeenCalledWith({ ...scope,
    cardId: preview.cardId, runId: preview.runId });
  expect(node('dialog').textContent).toContain('Format anpassen');
  expect(node('dialog').textContent).toContain(preview.headCommit);
  expect(node('dialog').textContent).toContain('src/format.ts');
  expect(node('dialog').textContent).not.toMatch(/Git-Autor|Gepusht/);
  await click('[aria-label="Schließen"]');
  api.previewTeamMemberResult.mockResolvedValueOnce({ ...preview, runId: 'unrelated' });
  await click('.cl-event-row');
  expect(text()).not.toContain('Format anpassen');
  expect(node('dialog [role=alert]')).toBeTruthy();
  expect(api.prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(api.sendTeamMemberResultShare).not.toHaveBeenCalled();
});

it('clears local results when permissions change while inspecting a run', async () => {
  const { api } = await mount(studio(true));
  let resolve!: (value: typeof preview) => void;
  api.previewTeamMemberResult.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await click('.cl-event-row');
  expect(node('dialog [role=status]')).toBeTruthy();
  api.teamWorkspace.mockResolvedValue(workspace);
  await act(async () => resolve(preview));
  expect(text()).not.toMatch(/Format anpassen|Eigene Läufe|src\/format/);
  expect(node('dialog')).toBeNull();
});

it('does not present a superseded own run as the current result or reopen a withdrawn report', async () => {
  const { api } = await mount(studio(true));
  await click('[data-commit]');
  api.teamBoard.mockResolvedValueOnce({ ...board, recentMemberRuns: [
    { ...runs[0], actorId: 'other', runId: 'newer', updatedAt: at(-1) }, ...runs,
  ] });
  api.teamJointOverview.mockResolvedValueOnce({ ...evidence, report: undefined });
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(node('dialog')).toBeNull();
  expect(node('.cl-event-row')).toBeNull();
  expect(text()).not.toContain('Vom Owner geteilter Prüfbericht');
  await refresh();
  expect(text()).toContain('Vom Owner geteilter Prüfbericht');
  expect(node('dialog')).toBeNull();
});

it('keeps the team time machine useful for viewers and never opens a local project by remote ID', async () => {
  const { api, onOpenCard } = await mount(studio(), {}, TeamMilestonesView);
  expect(text()).toContain('Meilensteine');
  expect(rows().map(row => row.dataset.commit)).toEqual([receipt.commit]);
  expect(node('.team-agent-setup')).toBeNull();
  expect(api.reviewBaseHistory).toHaveBeenCalledWith(scope);
  search('Basisrevision 6');
  await click('[data-commit]');
  expect(node('dialog').textContent).toContain('Lauf past-0');
  await click('dialog .cl-link');
  expect(onOpenCard).toHaveBeenCalledWith(cards[0]!.id);
  for (const call of [api.teamAgentSetup, api.teamManagerCoordination, api.teamJointOverview,
    api.useLocalReviewBase, api.listMilestones, api.checkoutMilestone, api.compareMilestone,
    api.previewTeamMemberResult]) expect(call).not.toHaveBeenCalled();
});

it('requires explicit local confirmation for the current team base, independently of historical revisions', async () => {
  const api = studio(true);
  api.teamAgentSetup.mockResolvedValue({ ...setup, checkoutPath: 'copy', localCommit: 'c'.repeat(40), canManage: true });
  api.useLocalReviewBase.mockResolvedValue({ ...setup, checkoutPath: 'current', localCommit: setup.commit, ready: true });
  await mount(api, {}, TeamMilestonesView);
  expect(api.teamAgentSetup).toHaveBeenCalledExactlyOnceWith(scope);
  expect(text()).toContain('Auf diesem Gerät steht die Umstellung noch aus');
  expect(text()).not.toContain('Projektstand für alle ändern');
  await click('[data-commit]');
  expect(node('dialog').textContent).toContain(receipt.commit);
  expect(node('dialog .team-setup-local')).toBeNull();
  await click('[aria-label="Schließen"]');
  await click('.team-setup-local');
  expect(text()).toContain('Dein bisheriger Ordner bleibt unverändert.');
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
  await click('.team-setup-confirm-local');
  expect(api.useLocalReviewBase).toHaveBeenCalledExactlyOnceWith({ workspaceId: scope.workspaceId, projectId: scope.projectId,
    memberId: scope.expectedMemberId, commit: setup.commit, expectedRevision: setup.revision, confirmed: true });
  expect(text()).toContain('Arbeitskopie bereit');
  expect(api.publishTeamAgentBase).not.toHaveBeenCalled();
});

it('drops an open device confirmation on loss of start permission and keeps only visible past receipts', async () => {
  const api = studio(true);
  api.teamAgentSetup.mockResolvedValue({ ...setup, checkoutPath: 'copy', localCommit: 'c'.repeat(40) });
  await mount(api, {}, TeamMilestonesView);
  await click('.team-setup-local');
  expect(node('.team-setup-confirm-local')).toBeTruthy();
  api.teamWorkspace.mockResolvedValue(workspace);
  let resolve!: (value: typeof board) => void;
  api.teamBoard.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await refresh();
  expect(node('.team-agent-setup')).toBeNull();
  await act(async () => resolve(board));
  expect(rows().map(row => row.dataset.commit)).toEqual([receipt.commit]);
  expect(api.useLocalReviewBase).not.toHaveBeenCalled();
});

it.each([[TeamChangelogView, true, 'Code-Belege sind bei „Nur Planung“ gesperrt'], [TeamMilestonesView, true, 'Code-Belege sind bei „Nur Planung“ gesperrt'],
  [TeamChangelogView, undefined, 'bis du ein GitHub-Konto bestätigst']] as const)(
  'opens the history without code rights and explains the gap instead of reporting lost access', async (View, planningOnly, reason) => {
  const api = studio();
  api.teamWorkspace.mockResolvedValue({ member: { ...workspace.member, ...(planningOnly && { planningOnly }) },
    projects: [{ id: scope.projectId, canStartAgent: false, canReadCode: false }] });
  for (const call of [api.reviewBaseHistory, api.teamJointOverview]) call.mockRejectedValue(Error('Team action is not permitted for this project.'));
  await mount(api, {}, View);
  expect(text().split(reason).length).toBe(2);
  expect(text()).not.toMatch(/Projektzugriff nicht bestätigt|konnten nicht geladen werden|Der Ausschnitt ist begrenzt|erscheint der erste|erscheinen geteilte/);
  expect(rows()).toEqual([]);
  for (const call of [api.reviewBaseHistory, api.teamJointOverview]) expect(call).not.toHaveBeenCalled();
});

it.each([['de', 'Öffne einen Stand, um die zugehörigen Karten und Läufe zu sehen. Auf diesem Gerät kannst du nur die aktuelle Teambasis übernehmen.'],
  ['en', 'Open a state to see its cards and runs. On this device you can only take over the current team base.'],
  ['fr', 'Ouvrez un état pour voir les cartes et les exécutions associées. Sur cet appareil, vous pouvez seulement reprendre la base actuelle de l’équipe.'],
  ['zh-CN', '打开一个状态即可查看相关的卡片和运行。 在此设备上只能采用当前的团队基础。'],
  ['ru', 'Откройте состояние, чтобы увидеть его карточки и запуски. На этом устройстве можно принять только текущую основу команды.']] as const)(
  'says in %s what the adopted states are for', async (language, wording) => {
    await mount(studio(true), {}, props => <UiLanguageContext.Provider value={language}><TeamMilestonesView {...props} /></UiLanguageContext.Provider>);
    expect(node('.team-history-bases > p').textContent).toBe(wording);
  });

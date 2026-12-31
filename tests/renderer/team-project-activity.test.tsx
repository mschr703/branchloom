// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamActiveMemberRunPage, TeamMemberRunEvent } from '../../src/main/team-workspace';
import type { TeamManagerCoordinationOverview, TeamManagerGroupStatus } from '../../src/shared/team-manager-coordination';
import type { JointOverview } from '../../src/shared/team-joint-result';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { TeamProjectActivity } from '../../src/renderer/components/TeamProjectActivity';
import { activityLanes, activityWindow, combinedTests, currentRead, projectHistory,
  reportTargets, sharedGitReport, visibleCoordination } from '../../src/renderer/team-project-activity';

const scope = { projectId: 'project', workspaceId: 'team' };
const memberId = 'ada';
const origin = Date.parse('2026-03-10T12:00:00Z');
const at = (seconds: number) => new Date(origin + 1000 * seconds).toISOString();
const card = (id: string, title: string) => ({
  id, title, columnId: 'work', priority: 'none' as const, planningArea: null, nextStep: null,
  runningSince: null, revision: 1, assigneeMemberId: null, plannedDueDate: null, completedAt: null, memberRun: null,
});
const board: CollaborativeTeamBoard = {
  cards: [card('shop', 'Shop'), card('items', 'Inventar')], observedAt: at(0),
  projectName: 'Markt', columns: [{ id: 'work', name: 'Arbeit' }], recentMemberRuns: [],
  queueState: 'off', projectPauseState: 'active', truncated: false,
};
const event = (sequence: number, kind: TeamMemberRunEvent['kind'], seconds: number,
  extra: Partial<TeamMemberRunEvent> = {}): TeamMemberRunEvent => ({
  sequence, kind, occurredAt: at(seconds), projectId: scope.projectId,
  cardId: 'shop', cardTitle: 'Früherer Titel', actorId: memberId, actorName: 'Ada', runId: 'run-shop', ...extra,
});
const active: TeamActiveMemberRunPage = { observedAt: at(0), runs: [], truncated: false };
const running = { cardId: 'shop', cardTitle: 'Shop', actorId: memberId, actorName: 'Ada',
  runId: 'run-shop', updatedAt: at(-3), state: 'running' as const, stopRequestedAt: null };
const checkpoint = { sourceId: 7, projectId: 'project', cardId: 'shop', cardTitle: 'Shop',
  actorId: memberId, actorName: 'Ada', runId: 'run-shop', reportedAt: at(-20) };
const series = [event(1, 'reserved', -100), event(2, 'running', -75), event(3, 'succeeded', 0)];
const page = (events: TeamMemberRunEvent[]) => ({ events, hasMore: false });
const group: TeamManagerGroupStatus = {
  locked: false, stale: false, state: 'unchecked', groupId: 'order', revision: 5,
  cardIds: ['shop', 'items'], expectedCards: { shop: 1, items: 1 }, expectedMessages: 0,
  runs: ['shop', 'items'].map(cardId => ({ cardId, runId: 'run-' + cardId, at: at(-90), state: 'finished' })),
  detail: 'Rohtext nicht im Verlauf', agreement: 'Abstimmung',
};
const overview: TeamManagerCoordinationOverview = { ...scope, canAnalyze: false, canManage: false, groups: [],
  proposals: [], truncated: false };
const linked = { ...board, cards: board.cards.map(row => ({ ...row,
  coordination: { id: 'order', openQuestions: 0, reportSharedAt: at(-1) } })) };
const ownerReport: JointOverview = {
  ...scope, memberId, groupId: 'order', revision: 5, owner: false, baseCommit: 'c'.repeat(40),
  selection: 'a'.repeat(64), fingerprint: 'b'.repeat(64),
  parts: group.runs.map(run => ({ cardId: run.cardId, runId: run.runId!, actorId: 'other', generation: 1,
    canShare: false, digest: 'c'.repeat(64), sharedAt: at(-10), fileCount: 1 })),
  report: { commit: 'a'.repeat(40), checkedAt: at(-5), sharedAt: at(-1), outcome: 'fields-passed' },
};

it('places points by actual time, keeps every timestamp across collisions and excludes future reports', () => {
  const events = [...series, event(4, 'running', 30), event(5, 'running', -2, { cardId: 'removed' })];
  const facts = projectHistory({ ...page(events), active }, board, memberId, 0);
  const window = activityWindow(facts, origin, 0);
  expect(window.points.map(point => point.id)).toEqual(['event-3', 'event-2', 'event-1']);
  const [wide] = activityLanes(window, 500);
  expect(wide!.points).toEqual([0, .25, 1]);
  expect(wide!.clusters).toHaveLength(3);
  const [compact] = activityLanes(window, 150);
  expect(compact!.points).toEqual([0, .25, 1]);
  expect(compact!.clusters.map(cluster => cluster.items.length)).toEqual([2, 1]);
  expect(activityWindow(facts, origin + 3_600_000, 1).points).toHaveLength(1);
  const single = activityWindow([facts[0]!], origin, 0);
  expect(single.to - single.from).toBe(60_000);
  expect(activityLanes(single, 150)[0]!.points).toEqual([1]);
});

it('does not infer progress, worker identity or duplicate current runs from a stop, checkpoint or review', () => {
  const events = [event(1, 'running', -80), event(2, 'stop_requested', -4, { actorId: 'manager', actorName: 'Alex' })];
  const open = { ...active, runs: [running], checkpoints: [checkpoint] };
  const waiting = projectHistory({ ...page(events), active: open }, board, 'manager', 0);
  expect(waiting.map(item => item.title)).toContain('Stopp angefordert · Bestätigung offen');
  expect(waiting.filter(item => item.current)).toHaveLength(1);
  expect(waiting.some(item => item.ownRun)).toBe(false);
  expect(waiting.find(item => item.id === 'device-7')?.source).toBe('Gerätemeldung G#7');
  const moved = event(3, 'succeeded', -1, { reviewMove: { movedAt: at(0), afterGroupCheck: true, committedRevision: 4 } });
  const result = projectHistory({ ...page([...events, moved]), active: open }, board, memberId, 0);
  expect(result.some(item => item.current)).toBe(false);
  expect(result.find(item => item.tone === 'review')).toMatchObject({ at: origin, source: 'Kartenrevision 4 · Meldung #3' });
  expect(result.find(item => item.id === 'event-3')?.at).toBe(origin - 1_000);
});

it('calls the end of a run stopped once somebody had asked for it', () => {
  const end = (events: Parameters<typeof page>[0]) => projectHistory({ ...page(events), active }, board, memberId, 0).find(item => item.id === 'event-3');
  const start = event(1, 'running', -80), stop = event(2, 'stop_requested', -4, { actorId: 'manager', actorName: 'Alex' });
  expect(end([start, stop, event(3, 'failed', -1)])).toMatchObject({ title: 'Auf Wunsch gestoppt', tone: 'attention' });
  expect(end([start, event(3, 'failed', -1)])).toMatchObject({ title: 'Agent fehlgeschlagen', tone: 'failed' });
});

it('advances freshness from the coordinator clock even if a local clock is far ahead', () => {
  const current = (elapsed: number) => projectHistory({ ...page([event(1, 'running', -3)]),
    active: { ...active, runs: [running] } }, board, memberId, elapsed);
  expect(current(42_000)).toHaveLength(1);
  expect(current(42_000)[0]?.current).toBe('fresh');
  expect(current(42_001)[0]?.current).toBe('uncertain');
  expect(currentRead(origin, origin - 1)).toBe(false);
  expect(currentRead(origin, origin + 45_001)).toBe(false);
});

it('separates a test receipt from the owner report and validates the whole group before revealing either', () => {
  const tested = { ...group, state: 'passed' as const, combinedTest: {
    head: 'f'.repeat(40), state: 'passed' as const, at: at(-8), detail: 'Internal output' } };
  const data = { ...overview, groups: [tested] };
  expect(visibleCoordination(data, board).groups).toHaveLength(0);
  expect(visibleCoordination(data, linked).groups).toHaveLength(1);
  expect(combinedTests(data)[0]).toMatchObject({ commit: tested.combinedTest.head, title: 'Gemeinsamer npm-Test bestanden' });
  for (const extra of [{ locked: true }, { stale: true }, { runs: [] }, { combinedTest: { ...tested.combinedTest, head: 'untrusted' } }]) {
    expect(combinedTests({ ...overview, groups: [{ ...tested, ...extra }] })).toEqual([]);
  }
  expect(reportTargets(data, board)).toEqual([]);
  const target = reportTargets(data, linked)[0]!;
  expect(sharedGitReport(ownerReport, data, memberId, target)).toMatchObject({ source: 'Vom Owner geteilter Prüfbericht', at: origin - 1000 });
  for (const extra of [{ memberId: 'other' }, { projectId: 'other' }, { workspaceId: 'other' }, { revision: 6 },
    { report: { ...ownerReport.report!, sharedAt: at(-2) } }, { fingerprint: null }, { parts: [] },
    { parts: ownerReport.parts.map(part => ({ ...part, runId: 'different' })) }]) {
    expect(sharedGitReport({ ...ownerReport, ...extra }, data, memberId, target)).toBeNull();
  }
});

type Props = ComponentProps<typeof TeamProjectActivity>;
const click = (node: HTMLElement | null | undefined) => act(async () => { expect(node).toBeTruthy(); node!.click(); });
const tick = (ms = 5_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const text = () => document.body.textContent ?? '';
const studio = () => ({
  teamMemberRunEvents: vi.fn().mockResolvedValue(page(series)),
  teamActiveMemberRuns: vi.fn().mockResolvedValue(active),
  teamManagerCoordination: vi.fn().mockResolvedValue(overview),
  teamJointOverview: vi.fn().mockResolvedValue(ownerReport),
  localTeamUsage: vi.fn().mockResolvedValue({ runs: [{ runId: 'run-shop', cardId: 'shop', context: null,
    tokens: { inputTokens: 123, cachedInputTokens: 80, outputTokens: 31 } }], truncated: false }),
});
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
async function mount(api = studio(), options: Partial<Props> = {}, language: LanguagePreference = 'de') {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2029-01-01T10:00:00Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  const onOpenCard = vi.fn(), onReload = vi.fn();
  const render = (next: Partial<Props> = {}) => act(async () => {
    root.render(<UiLanguageContext.Provider value={language}>
      <TeamProjectActivity {...scope} memberId={memberId} board={board} onOpenCard={onOpenCard}
        canStartAgent={true} onReload={onReload} {...options} {...next} />
    </UiLanguageContext.Provider>);
  });
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    el.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  });
  await render();
  return { api, render, onOpenCard, onReload };
}

it('links the proportional graphic to the visible cards, supports keyboard navigation and a reversible time filter', async () => {
  const view = await mount();
  const scopeRead = { ...scope, expectedMemberId: memberId };
  expect(view.api.teamMemberRunEvents).toHaveBeenCalledWith(scopeRead);
  expect(view.api.teamActiveMemberRuns).toHaveBeenCalledWith(scopeRead);
  expect(view.api.teamManagerCoordination).toHaveBeenCalledWith(scopeRead);
  expect(text()).not.toContain('Früherer Titel');
  const points = document.querySelectorAll<HTMLButtonElement>('.tpa-point');
  expect([...points].map(point => point.style.left)).toEqual(['0%', '25%', '100%']);
  const key = (node: HTMLElement, value: string) => act(async () => {
    node.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: value }));
  });
  await key(points[0]!, 'ArrowRight');
  expect(document.activeElement).toBe(points[1]);
  await click(points[1]);
  expect(document.querySelectorAll('.tpa-event')).toHaveLength(1);
  expect(text()).toContain('Koordinator #2');
  await click(find('.tpa-cards button'));
  expect(view.onOpenCard).toHaveBeenCalledWith('shop');
  await key(points[1]!, 'Escape');
  expect(document.querySelectorAll('.tpa-event')).toHaveLength(3);
  const select = find('select') as HTMLSelectElement;
  await view.render({ board: { ...board, observedAt: at(7200) } });
  await act(async () => { select.value = '1'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(text()).toContain('Keine Meldung in diesem Zeitraum');
  await click(find('.tpa-empty button'));
  expect(document.querySelectorAll('.tpa-event')).toHaveLength(3);
});

it('keeps visible card numbers short, unique and actionable even when titles and prefixes coincide', async () => {
  const cards = ['e54d3a9c', 'e54d3a9d', '09cc1ea0'].map(id => card(id, 'Katalog'));
  const api = studio();
  api.teamMemberRunEvents.mockResolvedValue(page(cards.map(({ id }, index) => event(index + 1,
    'succeeded', -index, { cardId: id, runId: 'run-' + id }))));
  const { onOpenCard } = await mount(api, { board: { ...board, cards } });
  const links = [...document.querySelectorAll<HTMLButtonElement>('.tpa-cards button')];
  expect(links.map(link => link.querySelector('.tpa-card-number')?.textContent))
    .toEqual(['#e54d3a9c', '#e54d3a9d', '#09cc1e']);
  expect(links[1]?.getAttribute('aria-label')).toContain('Katalog · #e54d3a9d');
  await click(links[1]);
  expect(onOpenCard).toHaveBeenCalledWith('e54d3a9d');
});

it('loads only the selected own run on demand and drops local evidence on a card or permission change', async () => {
  const { api, render } = await mount();
  expect(api.localTeamUsage).not.toHaveBeenCalled();
  expect(find('.tpa-provider')).toBeNull();
  await click(find('.tpa-event-summary'));
  expect(api.localTeamUsage).toHaveBeenCalledWith({ ...scope, expectedMemberId: memberId, cardId: 'shop', runId: 'run-shop' });
  expect(find('.tpa-provider')?.textContent).toBe('Codex');
  expect(find('.tpa-provider svg[data-kind="codex"]')).toBeTruthy();
  expect(text()).toContain('154 Token');
  expect(text()).toContain('80 aus Cache');
  await render({ canStartAgent: false });
  expect(text()).not.toContain('154 Token');
  expect(find('.tpa-provider')).toBeNull();
  await render({ board: { ...board, cards: [board.cards[1]!] } });
  expect(text()).not.toContain('Ada');
  expect(find('.tpa-cards button')).toBeNull();
  await render({ memberId: 'different' });
  await click(find('.tpa-event-summary'));
  expect(api.localTeamUsage).toHaveBeenCalledTimes(1);
  expect(text()).not.toContain('Eigener Lauf');
});

it('never attributes Codex from a different run, invalid counts, context alone or an incomplete receipt', async () => {
  const api = studio();
  const run = { runId: 'run-shop', cardId: 'shop', context: { addedCharacters: 40 },
    tokens: { inputTokens: 110, cachedInputTokens: 10, outputTokens: 11 } };
  const { render } = await mount(api);
  for (const sample of [{ runs: [{ ...run, cardId: 'other' }] }, { runs: [{ ...run, runId: 'other' }] },
    { runs: [{ ...run, tokens: null }] }, { runs: [{ ...run, tokens: { ...run.tokens, cachedInputTokens: 111 } }] },
    { runs: [run], truncated: true }, { runs: [run, run] }]) {
    api.localTeamUsage.mockResolvedValueOnce({ truncated: false, ...sample });
    await click(find('.tpa-event-summary'));
    expect(find('.tpa-provider')).toBeNull();
    expect(text()).not.toContain('121 Token');
    await click(find('.tpa-event-summary'));
  }
  await click(find('.tpa-event-summary'));
  expect(find('.tpa-provider')).toBeTruthy();
  await render({ memberId: 'different' });
  expect(find('.tpa-provider')).toBeNull();
});

it('distinguishes empty, disconnected and revoked access without showing raw failures or stale links', async () => {
  const api = studio();
  api.teamMemberRunEvents.mockResolvedValueOnce(page([]));
  const options = { results: <span>Ergebnisse</span>, attention: () => <span>Projektaktionen</span> };
  const { render, onReload } = await mount(api, options);
  expect(text()).toContain('Noch keine Meldungen');
  await render({ offline: true });
  expect(text()).toContain('Verbindung unterbrochen');
  expect(find('.tpa-header [hidden]')?.textContent).toBe('Ergebnisse');
  expect(text()).not.toContain('Projektaktionen');
  await render({ boardReadAt: Date.now() - 46_000 });
  expect(text()).toContain('veraltet');
  await render();
  expect(text()).toContain('Agent fertig');
  api.teamActiveMemberRuns.mockRejectedValueOnce(new Error('Team action is not permitted for this project. secret detail'));
  await tick();
  expect(text()).toContain('Projektzugriff nicht bestätigt');
  expect(text()).not.toMatch(/Ada|Shop|secret|Ergebnisse|Projektaktionen/);
  const calls = api.teamMemberRunEvents.mock.calls.length;
  await tick(30_000);
  expect(api.teamMemberRunEvents).toHaveBeenCalledTimes(calls);
  await click(find('.tpa-refresh'));
  expect(onReload).toHaveBeenCalledOnce();
  expect(text()).toContain('Agent fertig');
});

it('keeps an open result window while this view has nothing current to show and closes it with the access', async () => {
  const api = studio();
  const { render } = await mount(api, { results: <input className="open-result" /> });
  const open = () => find('.open-result') as HTMLInputElement | null;
  const shown = () => !!open() && !open()!.closest('[hidden]');
  expect(shown()).toBe(true);
  open()!.value = 'Half a note';
  for (const state of [{ offline: true }, { boardReadAt: Date.now() - 46_000 }]) {
    await render(state);
    expect(shown()).toBe(false);
    expect(open()?.value).toBe('Half a note');
    await render();
    expect(shown()).toBe(true);
    expect(open()?.value).toBe('Half a note');
  }
  let away = true;
  const visible = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => away);
  onTestFinished(() => visible.mockRestore());
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(open()?.value).toBe('Half a note');
  away = false;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(shown()).toBe(true);
  expect(open()?.value).toBe('Half a note');
  api.teamActiveMemberRuns.mockRejectedValueOnce(new Error('Team action is not permitted for this project.'));
  await tick();
  expect(open()).toBeNull();
});

it('scopes delayed reads to the active project and ignores late replies from before a reload', async () => {
  const a = pending<ReturnType<typeof page>>(), b = pending<ReturnType<typeof page>>();
  const api = studio();
  api.teamMemberRunEvents.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
    .mockResolvedValue(page([event(15, 'failed', -10, { projectId: 'next', actorName: 'Bo' })]));
  const { render } = await mount(api);
  expect(text()).toContain('Meldungen werden geladen');
  await tick(15_000);
  expect(api.teamMemberRunEvents).toHaveBeenCalledTimes(1);
  await render({ projectId: 'next' });
  await click(find('.tpa-refresh'));
  expect(text()).toContain('Bo');
  await act(async () => { a.resolve(page(series)); b.reject(new Error('Team account changed')); });
  expect(text()).toContain('Agent fehlgeschlagen');
  expect(text()).not.toMatch(/Ada|Projektzugriff nicht bestätigt/);
  expect(api.teamMemberRunEvents).toHaveBeenLastCalledWith({ ...scope, projectId: 'next', expectedMemberId: memberId });
});

it('clears inaccessible data on tab return and rejects wrong-project receipts', async () => {
  const api = studio();
  const delayed = pending<ReturnType<typeof page>>();
  api.teamMemberRunEvents.mockResolvedValueOnce(page(series)).mockReturnValueOnce(delayed.promise);
  await mount(api);
  expect(text()).toContain('Ada');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(text()).not.toContain('Ada');
  await act(async () => { delayed.resolve(page([event(1, 'running', 0, { projectId: 'unrelated' })])); });
  expect(text()).toContain('nicht erreichbar');
  expect(find('.tpa-point')).toBeNull();
  api.teamActiveMemberRuns.mockResolvedValueOnce({ ...active, checkpoints: [{ ...checkpoint, projectId: 'unrelated' }] });
  await tick();
  expect(text()).not.toContain('Ada');
  await tick();
  expect(text()).toContain('Ada');
});

it('keeps current status separate from terminal evidence and expires a stalled poll', async () => {
  const api = studio();
  const delayed = pending<TeamActiveMemberRunPage>();
  api.teamMemberRunEvents.mockResolvedValueOnce(page([event(1, 'running', -43)])).mockResolvedValue(page(series));
  api.teamActiveMemberRuns.mockResolvedValueOnce({ ...active, runs: [{ ...running, updatedAt: at(-43) }] })
    .mockReturnValueOnce(delayed.promise);
  await mount(api);
  expect(text()).toContain('Läuft');
  await tick();
  expect(text()).toContain('Zustand ungewiss');
  await tick(45_001);
  expect(text()).toContain('veraltet');
  expect(text()).not.toContain('Ada');
  await act(async () => { delayed.resolve(active); });
  expect(text()).toContain('veraltet');
  await tick();
  expect(text()).toContain('Agent fertig');
  expect(text()).not.toContain('Läuft');
});

it('confirms authorized Git metadata at a slow cadence and drops it immediately when the board hint disappears', async () => {
  const api = studio();
  const data = { ...overview, groups: [group] };
  api.teamManagerCoordination.mockResolvedValue(data);
  const attention = vi.fn((value: TeamManagerCoordinationOverview | null) => value?.groups.length ? <span>Signal</span> : null);
  const { render } = await mount(api, { board: linked, attention });
  expect(attention).toHaveBeenLastCalledWith(data);
  expect(api.teamJointOverview).toHaveBeenCalledWith({ ...scope, memberId, groupId: 'order', revision: 5 });
  expect(text()).toContain('Vom Owner geteilter Prüfbericht');
  expect(text()).toContain('aaaaaaaaaa');
  expect(text()).not.toContain('Rohtext');
  await render({ board: { ...linked, observedAt: at(4) } });
  await tick(15_000);
  expect(api.teamManagerCoordination).toHaveBeenCalledTimes(1);
  expect(api.teamJointOverview).toHaveBeenCalledTimes(1);
  await tick(15_000);
  expect(api.teamJointOverview).toHaveBeenCalledTimes(2);
  await render({ board });
  expect(text()).not.toMatch(/aaaaaaaaaa|Vom Owner geteilter Prüfbericht|Signal/);
  expect(api.teamJointOverview).toHaveBeenCalledTimes(2);
});

const historyId = (prefix: string) => prefix + '00-0000-4000-8000-000000000001';
const adoption = { revision: 6, adoptedAt: at(-50), commit: 'e'.repeat(40), groupId: historyId('ca1000'),
  groupRevision: 4, sources: [{ cardId: historyId('ca1100'), runId: historyId('fe1100') },
    { cardId: historyId('ca1200'), runId: historyId('fe1200') }] };
const sourceCards = adoption.sources.map(({ cardId }, index) => card(cardId, 'Projektteil ' + index));
const historyBoard = { ...board, cards: [...board.cards, ...sourceCards] };
const historyLinked = { ...linked, cards: [...linked.cards, ...sourceCards] };
const basePage = { projectId: scope.projectId, entries: [adoption], truncated: false };

const searchActivity = (query: string) => act(async () => {
  const input = find('.tpa-search input')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const chooseStatus = (value: string) => act(async () => {
  const select = find('.tpa-status') as HTMLSelectElement;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
});
function counts(count: number) {
  expect(document.querySelectorAll('.tpa-event')).toHaveLength(count);
  expect(document.querySelectorAll('.tpa-tick')).toHaveLength(count);
}

const mobileFailure = { revision: 1, sharedAt: at(0), summary: {
  route: { checkedAt: at(-3), desktop: { passed: 2, failed: 0, open: 0 }, mobile: { passed: 1, failed: 1, open: 0 } },
  manual: { checkedAt: at(-10), counts: { passed: 1, failed: 0, open: 1 } },
} };

it.each([['de', 'Abweichung · Mobil'], ['en', 'Mismatch · Mobile'], ['fr', 'Écart · Mobile'],
  ['zh-CN', '有差异 · 移动端'], ['ru', 'Расхождение · Телефон']] as const)(
  'keeps a failed mobile check searchable beside a passed JSON test until withdrawal (%s)', async (language, failure) => {
    const api = studio();
    api.teamManagerCoordination.mockResolvedValue({ ...overview, groups: [group] });
    api.teamJointOverview.mockResolvedValue({ ...ownerReport, checkStatus: mobileFailure });
    const view = await mount(api, { board: linked, canStartAgent: false }, language);
    await chooseStatus('failed');
    await searchActivity(failure);
    counts(1);
    await click(find('.tpa-event-summary'));
    expect(find('.joint-check-summary dd[data-failed="true"] span')?.textContent).toContain('1');
    expect(find('.joint-check-summary code')?.title).toBe(ownerReport.report!.commit);
    expect(find('.joint-check-summary button')).toBeNull();
    expect(text()).toContain('JSON');
    await click(find('.tpa-cards button:nth-child(2)'));
    expect(view.onOpenCard).toHaveBeenCalledExactlyOnceWith('items');
    api.teamJointOverview.mockResolvedValue({ ...ownerReport, checkStatus: { revision: 2, summary: null, sharedAt: null } });
    await tick(30_000);
    counts(0);
    expect(text()).not.toContain(failure);
    expect(find('.joint-check-summary')).toBeNull();
    await searchActivity('');
    await chooseStatus('checks');
    counts(1);
    expect(text()).toContain('JSON');
    expect(api.localTeamUsage).not.toHaveBeenCalled();
  });

it('never promotes malformed or future counts to a shared check and keeps each selection distinct', () => {
  const data = { ...overview, groups: [group] };
  const target = reportTargets(data, linked)[0]!;
  const previous = sharedGitReport(ownerReport, data, memberId, target)!;
  for (const status of [{ ...mobileFailure, sharedAt: at(1) }, { ...mobileFailure, sharedAt: at(-2) },
    { ...mobileFailure, summary: { ...mobileFailure.summary, observation: 'Private text' } }]) {
    const item = sharedGitReport({ ...ownerReport, checkStatus: status }, data, memberId, target)!;
    expect(item.checks).toBeUndefined();
    expect(item.tone).toBe('git');
    expect(JSON.stringify(item)).not.toContain('Private text');
  }
  expect(sharedGitReport({ ...ownerReport, fingerprint: 'c'.repeat(64) }, data, memberId, target)?.id).not.toBe(previous.id);
});

it('filters the timeline and rows together by visible title, person, full run ID, source, card number, hash and status', async () => {
  const api = { ...studio(), reviewBaseHistory: vi.fn().mockResolvedValue(basePage) };
  const id = 'just-one-long-run-id';
  api.teamMemberRunEvents.mockResolvedValue(page([...series,
    event(4, 'failed', -15, { actorId: 'bea', actorName: 'Bea', cardId: 'items', runId: id }),
    event(5, 'failed', -10, { cardId: 'hidden', runId: 'secret-run' })]));
  await mount(api, { board: historyBoard });
  counts(5);
  await searchActivity('bEa   inventar');
  counts(1);
  expect(find('.tpa-person')?.textContent).toBe('Bea');
  await click(find('.tpa-point'));
  expect(find('.tpa-selection')?.textContent).toContain('Bea · Agent fehlgeschlagen');
  expect(find('.tpa-details')?.textContent).toContain(id);
  await chooseStatus('success');
  counts(0);
  expect(text()).toContain('Keine passenden Meldungen');
  await click(find('.tpa-empty button'));
  counts(5);
  expect(document.activeElement).toBe(find('.tpa-search input'));
  expect(find('.tpa-selection')).toBeNull();
  for (const query of [id, '#ca1200', adoption.commit.toUpperCase(), 'Basisrevision 6']) {
    await searchActivity(query);
    counts(1);
  }
  await chooseStatus('base');
  counts(1);
  await click(find('.tpa-git-filter'));
  counts(1);
  await click(find('.tpa-results .tpa-reset'));
  counts(5);
  expect(find('.tpa-git-filter')?.getAttribute('aria-pressed')).toBe('false');
  for (const query of ['Früherer Titel', 'secret-run', adoption.sources[0]!.runId, 'code']) {
    await searchActivity(query);
    counts(0);
  }
  await searchActivity('Ada');
  counts(3);
  await chooseStatus('success');
  counts(1);
  expect(api.teamMemberRunEvents).toHaveBeenCalledOnce();
  expect(api.localTeamUsage).not.toHaveBeenCalled();
});

it('limits agent matches to valid local receipts for visible worker rows and drops late replies', async () => {
  const api = studio();
  const valid = { runId: 'run-shop', cardId: 'shop', tokens: { inputTokens: 10, cachedInputTokens: 5, outputTokens: 7 } };
  api.teamMemberRunEvents.mockResolvedValue(page([...series,
    event(13, 'failed', -12, { actorId: 'other', cardId: 'items', runId: 'foreign' }),
    event(14, 'failed', -6, { cardId: 'hidden', runId: 'hidden' }),
    event(15, 'stop_requested', -4, { runId: 'not-my-worker' })]));
  const { render } = await mount(api);
  expect(api.localTeamUsage).not.toHaveBeenCalled();
  await searchActivity('coDEx');
  expect(api.localTeamUsage).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: memberId, visibleRuns: ['run-shop'] });
  counts(3);
  expect(document.querySelectorAll('.tpa-provider')).toHaveLength(3);
  expect(text()).not.toContain('154 Token');
  for (const sample of [{ runs: [valid], truncated: true }, { runs: [valid, valid] },
    { runs: [{ ...valid, tokens: null }] }, { runs: [{ ...valid, runId: 'foreign' }] },
    { runs: [{ ...valid, tokens: { ...valid.tokens, cachedInputTokens: 20 } }] },
    { runs: [{ ...valid, cardId: 'items' }] }]) {
    api.localTeamUsage.mockResolvedValueOnce({ truncated: false, ...sample });
    await tick(30_000);
    counts(0);
  }
  const delayed = pending<{ runs: typeof valid[]; truncated: boolean }>();
  api.localTeamUsage.mockReturnValueOnce(delayed.promise);
  await tick(30_000);
  await render({ canStartAgent: false });
  await act(async () => delayed.resolve({ runs: [valid], truncated: false }));
  expect(find('.tpa-provider')).toBeNull();
  const calls = api.localTeamUsage.mock.calls.length;
  await searchActivity('codex');
  counts(0);
  expect(api.localTeamUsage).toHaveBeenCalledTimes(calls);
});

const previewData = { runId: 'run-shop', cardId: 'shop', branch: 'branchloom/member-run-shop',
  baseCommit: '3'.repeat(40), headCommit: '4'.repeat(40), commitCount: 1, commitsTruncated: false,
  commits: [{ hash: '4'.repeat(40), subject: 'Local subject' }], eligibleForContentReview: true, blockers: [],
  pathsTruncated: false, changedPaths: ['src/local.ts'] };
const access = { member: { id: memberId, workspaceId: scope.workspaceId, revokedAt: null },
  projects: [{ id: scope.projectId, canStartAgent: true }] };
function resultStudio() {
  const restorers = (['showModal', 'close'] as const).map(method => {
    const proto = HTMLDialogElement.prototype;
    const original = Object.getOwnPropertyDescriptor(proto, method);
    Object.defineProperty(proto, method, { configurable: true, value: () => {} });
    return () => original ? Object.defineProperty(proto, method, original) : Reflect.deleteProperty(proto, method);
  });
  onTestFinished(() => restorers.forEach(restore => restore()));
  return { ...studio(), previewTeamMemberResult: vi.fn().mockResolvedValue(previewData),
    teamWorkspace: vi.fn().mockResolvedValue(access), prepareTeamMemberResultShare: vi.fn(),
    openTeamMemberWorktree: vi.fn(), sendTeamMemberResultShare: vi.fn() };
}

it('previews the latest own success for a card outside the last five project results without any transfer', async () => {
  const api = resultStudio();
  const recent = Array.from({ length: 5 }, (_, i) => ({ ...running, runId: 'another-' + i, cardId: 'items',
    state: 'succeeded' as const, exitCode: 0, updatedAt: at(-i) }));
  api.teamMemberRunEvents.mockResolvedValue(page([event(1, 'succeeded', -50), event(2, 'succeeded', -30,
    { actorId: 'other', cardId: 'items', runId: 'other' })]));
  const { onOpenCard } = await mount(api, { board: { ...board, recentMemberRuns: recent } });
  expect(document.querySelectorAll('.tpa-inspect')).toHaveLength(1);
  expect(api.previewTeamMemberResult).not.toHaveBeenCalled();
  await click(find('.tpa-inspect'));
  expect(api.previewTeamMemberResult).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedMemberId: memberId,
    cardId: 'shop', runId: 'run-shop' });
  expect(find('dialog')?.textContent).toContain('Local subject');
  expect(find('dialog')?.textContent).toContain('src/local.ts');
  expect(document.activeElement).toBe(find('dialog h3'));
  expect(api.localTeamUsage).not.toHaveBeenCalled();
  await click(find('dialog .cl-link'));
  expect(find('dialog')).toBeNull();
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('shop');
  for (const call of [api.openTeamMemberWorktree, api.prepareTeamMemberResultShare, api.sendTeamMemberResultShare])
    expect(call).not.toHaveBeenCalled();
});

it('shows the files of a run that made no commit, and says who saves them', async () => {
  const api = resultStudio();
  api.previewTeamMemberResult.mockResolvedValue({ ...previewData, headCommit: previewData.baseCommit, commitCount: 0, commits: [],
    open: { paths: ['src/local.ts'], more: false, seen: '5'.repeat(40) } });
  await mount(api);
  await click(find('.tpa-inspect'));
  expect(find('dialog')?.textContent).toContain('src/local.ts');
  expect(find('dialog')?.textContent).toContain('Branchloom sichert diese Dateien');
  expect(find('dialog')?.textContent).not.toContain('Keine Commits');
});

it('withdraws the preview on an active run, newer event, ambiguous actor, mismatched result or permission loss', async () => {
  const api = resultStudio();
  const { render } = await mount(api);
  await click(find('.tpa-inspect'));
  expect(text()).toContain('Local subject');
  await render({ board: { ...board, cards: [{ ...board.cards[0]!, memberRun: running }, board.cards[1]!] } });
  expect(find('dialog')).toBeNull();
  expect(find('.tpa-inspect')).toBeNull();
  for (const row of [{ ...running, actorId: 'other' }, { ...running, runId: 'newer' }, { ...running, exitCode: 1 }]) {
    await render({ board: { ...board, recentMemberRuns: [{ exitCode: 0, ...row, state: 'succeeded', updatedAt: at(0) }] } });
    expect(find('.tpa-inspect')).toBeNull();
  }
  await render();
  for (const other of [event(4, 'reserved', 0, { runId: 'newer' }), event(2, 'running', -2, { actorId: 'other' })]) {
    api.teamMemberRunEvents.mockResolvedValueOnce(page([series[2]!, other]));
    await tick();
    expect(find('.tpa-inspect')).toBeNull();
  }
  api.teamActiveMemberRuns.mockResolvedValueOnce({ ...active, runs: [{ ...running, runId: 'newer' }] });
  await tick();
  expect(find('.tpa-inspect')).toBeNull();
  await tick();
  await click(find('.tpa-inspect'));
  await render({ canStartAgent: false });
  expect(text()).not.toContain('Local subject');
  expect(find('.tpa-inspect')).toBeNull();
});

it('rejects unmatched, inaccessible and unsafe replies without printing paths or private failures', async () => {
  const api = resultStudio();
  await mount(api);
  for (const wrong of [{ branch: 'other' }, { cardId: 'items' }, { runId: 'superseded' }, { headCommit: '0'.repeat(40) },
    { changedPaths: ['../foreign.txt'] }, { changedPaths: ['C:/private/file'] }, null]) {
    if (wrong) api.previewTeamMemberResult.mockResolvedValueOnce({ ...previewData, ...wrong });
    else api.previewTeamMemberResult.mockRejectedValueOnce(Error('wrong device private path'));
    await click(find('.tpa-inspect'));
    expect(find('dialog [role=alert]')).toBeTruthy();
    expect(text()).not.toMatch(/Local subject|src\/local|foreign|private/);
    await click(find('dialog header button'));
  }
  api.teamWorkspace.mockResolvedValueOnce({ ...access, member: { ...access.member, id: 'other' } });
  await click(find('.tpa-inspect'));
  expect(text()).toContain('Projektzugriff nicht bestätigt');
  expect(text()).not.toMatch(/Local subject|src\/local|Ada/);
});

it('clears activity on explicit preview denial even if the previous workspace read still granted access', async () => {
  const api = resultStudio();
  api.previewTeamMemberResult.mockRejectedValueOnce(Error('Team access was revoked or is unavailable. private path'));
  await mount(api);
  await click(find('.tpa-inspect'));
  expect(text()).toContain('Projektzugriff nicht bestätigt');
  expect(text()).not.toMatch(/Ada|private path|Shop/);
  expect(find('dialog')).toBeNull();
  expect(api.teamWorkspace).not.toHaveBeenCalled();
});

it('does not re-open old results or invalidate another project after a pending inspection', async () => {
  const api = resultStudio();
  const delayed = pending<typeof previewData>();
  api.previewTeamMemberResult.mockReturnValueOnce(delayed.promise);
  const { render } = await mount(api);
  await click(find('.tpa-inspect'));
  api.teamMemberRunEvents.mockResolvedValue(page([event(50, 'succeeded', -1, { projectId: 'other', runId: 'other-run' })]));
  await render({ projectId: 'other' });
  await act(async () => delayed.reject(Error('Team account changed')));
  expect(find('dialog')).toBeNull();
  expect(find('.tpa-inspect')).toBeTruthy();
  expect(text()).not.toMatch(/Local subject|src\/local|Projektzugriff nicht bestätigt/);
});

it('forgets pending and displayed local results across close, account changes, card revisions and expiry', async () => {
  const api = resultStudio();
  const delayed = pending<typeof previewData>();
  api.previewTeamMemberResult.mockReturnValueOnce(delayed.promise);
  const { render } = await mount(api);
  await click(find('.tpa-inspect'));
  expect(find('dialog [role=status]')).toBeTruthy();
  await click(find('dialog header button'));
  await click(find('.tpa-inspect'));
  await act(async () => delayed.resolve({ ...previewData, commits: [{ hash: previewData.headCommit, subject: 'late data' }] }));
  expect(text()).toContain('Local subject');
  expect(text()).not.toContain('late data');
  expect(api.teamWorkspace).toHaveBeenCalledOnce();
  await render({ board: { ...board, cards: board.cards.map(row => ({ ...row, revision: 2 })) } });
  expect(find('dialog')).toBeNull();
  await click(find('.tpa-inspect'));
  await tick(45_001);
  expect(text()).not.toContain('Local subject');
  expect(find('dialog [role=alert]')?.textContent).toContain('abgelaufen');
  await click(find('dialog header button'));
  const check = pending<typeof access>();
  api.teamWorkspace.mockReturnValueOnce(check.promise);
  await click(find('.tpa-inspect'));
  await render({ memberId: 'someone' });
  await act(async () => check.resolve(access));
  expect(text()).not.toContain('Local subject');
  expect(find('.tpa-inspect')).toBeNull();
  expect(find('dialog')).toBeNull();
});

it.each([
  ['de', 'Agent fertig', 'Lokales Ergebnis ansehen', 'Filter zurücksetzen', 'Auf diesem Gerät'],
  ['en', 'Agent finished', 'View local result', 'Reset filters', 'On this device'],
  ['fr', 'Agent terminé', 'Voir le résultat local', 'Réinitialiser les filtres', 'Sur cet appareil'],
  ['zh-CN', '智能体已完成', '查看本地结果', '重置筛选', '在此设备上'],
  ['ru', 'Агент закончил', 'Посмотреть локальный результат', 'Сбросить фильтры', 'На этом устройстве'],
] as const)('uses %s for the search, timeline, row and local inspection', async (language, success, result, reset, local) => {
  await mount(resultStudio(), {}, language);
  await chooseStatus('success');
  expect(find('.tpa-point')?.getAttribute('title')).toContain(success);
  expect(find('.tpa-event-summary')?.textContent).toContain(success);
  expect(find('.tpa-results .tpa-reset')?.textContent).toBe(reset);
  expect(find('.tpa-inspect')?.textContent).toBe(result);
  await click(find('.tpa-inspect'));
  expect(find('dialog header')?.textContent).toContain(local);
});

it('plots only confirmed adoptions on their own lane, preserving links when older file shares expire', async () => {
  const api = { ...studio(), reviewBaseHistory: vi.fn().mockResolvedValue(basePage) };
  api.teamManagerCoordination.mockResolvedValue({ ...overview, groups: [group] });
  const { render, onOpenCard } = await mount(api, { board: historyLinked });
  expect(api.reviewBaseHistory).toHaveBeenCalledWith({ ...scope, expectedMemberId: memberId });
  expect(text()).toContain('Vom Owner geteilter Prüfbericht');
  await render({ board: historyBoard });
  expect(api.reviewBaseHistory).toHaveBeenCalledOnce();
  expect(text()).not.toContain('Vom Owner geteilter Prüfbericht');
  const point = find('.tpa-point[aria-label^="Projektbasis"]');
  expect(point?.style.left).toBe('50%');
  expect(point?.getAttribute('title')).toContain('Prüfstand als Projektbasis übernommen');
  await click(point);
  expect(find('.tpa-event-summary')?.textContent).toContain('Basisrevision 6');
  expect(find('.tpa-event-summary time')?.getAttribute('datetime')).toBe(adoption.adoptedAt);
  expect(find('.tpa-details')?.textContent).toContain(adoption.commit);
  expect(find('.tpa-details')?.textContent).not.toMatch(/keine Übernahme|Push|Deploy/);
  expect([...document.querySelectorAll('.tpa-card-number')].map(e => e.textContent)).toEqual(['#ca1100', '#ca1200']);
  expect(text()).not.toMatch(/fe1100|fe1200|ca1000/);
  await click(find('.tpa-cards button:last-child'));
  expect(onOpenCard).toHaveBeenCalledWith(adoption.sources[1]!.cardId);
  await click(find('.tpa-git-filter'));
  expect(find('.tpa-git-filter')?.getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelectorAll('.tpa-lane')).toHaveLength(1);
  expect(find('.tpa-event-summary')?.textContent).toContain(adoption.commit.slice(0, 10));
  expect(find('.tpa-log')?.textContent).not.toContain('Ada');
  await render({ board: { ...historyBoard, cards: historyBoard.cards.slice(0, -1) } });
  expect(text()).not.toContain(adoption.commit.slice(0, 10));
  expect(text()).toContain('Keine Git-Meldung');
  await click(find('.tpa-empty button'));
  expect(text()).toContain('Ada');
});

it('keeps ordinary history on old clients and 404s, drops previous commits, and clears all data on denial', async () => {
  const api = { ...studio(), reviewBaseHistory: vi.fn().mockResolvedValue(basePage) };
  const { render } = await mount(api, { board: historyBoard });
  expect(text()).toContain('Basisrevision 6');
  api.reviewBaseHistory.mockRejectedValueOnce(Error('HTTP 404 · unknown resource'));
  await tick(20_000);
  expect(text()).toContain('Agent fertig');
  expect(text()).not.toMatch(/Basisrevision 6|eeeeeeeeee|HTTP 404|unknown resource/);
  await tick(20_000);
  expect(text()).toContain('Basisrevision 6');
  api.reviewBaseHistory.mockRejectedValueOnce(Error('Team action is not permitted for this project.'));
  await tick(20_000);
  expect(text()).toContain('Projektzugriff nicht bestätigt');
  expect(text()).not.toMatch(/Basisrevision 6|Ada|eeeeeeeeee/);
  vi.stubGlobal('studio', studio());
  await render({ memberId: 'legacy' });
  expect(text()).toContain('Agent fertig');
  expect(find('.tpa-git-filter')).toBeNull();
});

it('rejects late, unrelated, future or invalid base receipts and does not infer a promotion from a report', async () => {
  const delayed = pending<typeof basePage>();
  const api = { ...studio(), reviewBaseHistory: vi.fn().mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce({ ...basePage, projectId: 'other' }).mockResolvedValue(basePage) };
  api.teamManagerCoordination.mockResolvedValue({ ...overview, groups: [group] });
  const { render } = await mount(api, { board: historyLinked });
  await render({ memberId: 'next' });
  expect(api.reviewBaseHistory).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: 'next' });
  await act(async () => delayed.resolve(basePage));
  expect(text()).not.toContain('Basisrevision 6');
  await render({ memberId });
  expect(text()).toContain('Basisrevision 6');
  const [a, b] = adoption.sources;
  for (const extra of [{ commit: '0'.repeat(40) }, { adoptedAt: at(1) }, { revision: 0 },
    { sources: [a, { ...b, cardId: a!.cardId }] }, { sources: [a, { ...b, cardId: 'private' }] },
    { sources: [a, { ...b, runId: a!.runId }] }, { sources: [a, { cardId: b!.cardId }] }]) {
    api.reviewBaseHistory.mockResolvedValueOnce({ ...basePage, entries: [{ ...adoption, ...extra }] });
    await tick(20_000);
    expect(text()).not.toContain('Basisrevision 6');
    expect(text()).toContain('Vom Owner geteilter Prüfbericht');
  }
});

it('limits report lookups, hides a superseded report and clears a denial from any active source', async () => {
  const api = studio();
  const groups = Array.from({ length: 5 }, (_, i) => ({ ...group, groupId: 'group-' + i,
    cardIds: ['a' + i, 'b' + i], expectedCards: { ['a' + i]: 1, ['b' + i]: 1 },
    runs: ['a' + i, 'b' + i].map(id => ({ ...group.runs[0]!, cardId: id, runId: 'run-' + id })) }));
  const many = { ...board, cards: groups.flatMap((g, i) => g.cardIds.map(id => ({
    ...card(id, 'Projektteil ' + id), coordination: { id: g.groupId, openQuestions: 0, reportSharedAt: at(-i) },
  }))) };
  api.teamManagerCoordination.mockResolvedValue({ ...overview, groups });
  api.teamJointOverview.mockRejectedValue(new Error('Report expired'));
  const { render } = await mount(api, { board: many });
  expect(api.teamJointOverview).toHaveBeenCalledTimes(4);
  expect(api.teamJointOverview.mock.calls.map(args => args[0].groupId)).toEqual(['group-0', 'group-1', 'group-2', 'group-3']);
  expect(text()).not.toContain('Report expired');
  const stale = pending<JointOverview>();
  api.teamManagerCoordination.mockResolvedValue({ ...overview, groups: [group] });
  api.teamJointOverview.mockReturnValueOnce(stale.promise);
  await render({ board: linked });
  await render({ board });
  await act(async () => { stale.resolve(ownerReport); });
  expect(text()).not.toContain('aaaaaaaaaa');
  api.teamJointOverview.mockRejectedValueOnce(new Error('Team access was revoked or is unavailable.'));
  await render({ board: linked });
  expect(text()).toContain('Projektzugriff nicht bestätigt');
  expect(text()).not.toContain('Ada');
});

it('keeps the activity open without code rights, asks for no protected history and says why once', async () => {
  const api = { ...studio(), reviewBaseHistory: vi.fn().mockRejectedValue(Error('Team action is not permitted for this project.')) };
  const { render } = await mount(api, { board: historyLinked, canStartAgent: false, codeLimit: 'planning' });
  await tick(20_000);
  expect(text()).toContain('Agent fertig');
  expect(text()).not.toContain('Projektzugriff nicht bestätigt');
  expect(api.reviewBaseHistory).not.toHaveBeenCalled();
  expect(api.teamJointOverview).not.toHaveBeenCalled();
  const sources = find('.tpa-sources')!.textContent!;
  expect(sources.split('Code-Belege sind bei „Nur Planung“ gesperrt').length).toBe(2);
  expect(sources).not.toMatch(/Bestätigte Übernahmen stehen|Der Owner teilt Prüfberichte|nicht verfügbar|begrenzt/);
  await render({ codeLimit: 'paused' });
  expect(find('.tpa-sources')!.textContent).toContain('bis du ein GitHub-Konto bestätigst');
  api.reviewBaseHistory.mockResolvedValue(basePage);
  await render({ codeLimit: undefined });
  expect(text()).toContain('Basisrevision 6');
  expect(find('.tpa-sources')!.textContent).not.toContain('Code-Belege sind');
});

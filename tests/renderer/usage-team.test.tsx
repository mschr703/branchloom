// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { TeamActiveMemberRunReport, TeamMemberRunEvent } from '../../src/main/team-workspace';
import type { LanguagePreference } from '../../src/renderer/language';
import type { ProjectSnapshot } from '../../src/shared/types';
import type { UsageSession } from '../../src/shared/usage';
import { UsagePanel } from '../../src/renderer/components/UsagePanel';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const now = Date.parse('2026-11-24T12:00:00.000Z');
const at = (minutes: number) => new Date(now + 60_000 * minutes).toISOString();
const names: Record<string, string> = { ada: 'Ada', bo: 'Bo', cem: 'Cem', dora: 'Dora' };
const event = (sequence: number, runId: string, kind: TeamMemberRunEvent['kind'], minutes: number, actorId: string, cardId = 'beds'): TeamMemberRunEvent =>
  ({ sequence, runId, kind, occurredAt: at(minutes), projectId: 'garden', cardId, cardTitle: cardId, actorId, actorName: names[actorId]! });
const reports = [
  event(1, 'b1', 'running', -120, 'bo'), event(2, 'b1', 'succeeded', -90, 'bo'),
  event(3, 'b2', 'running', -60, 'bo', 'paths'), event(4, 'b2', 'failed', -50, 'bo', 'paths'),
];
const own: UsageSession[] = [{ id: 'mine', cardId: 'beds', cardTitle: 'Beds', agentId: 'codex', state: 'exited', startedAt: at(-30), endedAt: at(-25),
  exitCode: 0, origin: 'direct', workflowId: null, workflowName: null, tokens: { inputTokens: 900, cachedInputTokens: 0, outputTokens: 100 },
  launch: { provider: 'codex', model: 'gpt-large', effort: 'high' } }];
const member = (id: string) => ({ id, displayName: names[id]!, role: 'developer', roleRevision: 1, projectAccess: 'edit' });

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const text = () => document.body.textContent ?? '';
const runner = () => find<HTMLSelectElement>('.usage-runner');
const openFilters = () => act(async () => find('.usage-filter-toggle')!.click());
const figure = (measure: string) => find(`[data-measure="${measure}"] strong`)?.textContent;
const choose = (select: HTMLSelectElement | null, start: string) => act(async () => {
  select!.value = [...select!.options].find(option => option.textContent!.startsWith(start))!.value;
  select!.dispatchEvent(new Event('change', { bubbles: true }));
});
const rows = () => all('.usage-recent-row').map(row => row.querySelector('.usage-run-open')!.firstChild!.textContent + ' ' +
  (row.querySelector('.is-person')?.textContent ?? '')).map(row => row.trim());
const coverage = () => find('.run-coverage')?.textContent;

const studio = {
  usageSessions: vi.fn(), teamWorkspace: vi.fn(), teamProjectMembers: vi.fn(), teamMemberRunEvents: vi.fn(), teamActiveMemberRuns: vi.fn(),
};
const openCard = vi.fn(), openSession = vi.fn(), openTeamRun = vi.fn();
const page = (events: TeamMemberRunEvent[], hasMore = false) => studio.teamMemberRunEvents.mockResolvedValue({ events, hasMore });

beforeEach(() => {
  vi.clearAllMocks();
  studio.usageSessions.mockResolvedValue({ sessions: own, truncated: false });
  studio.teamWorkspace.mockResolvedValue({ member: { id: 'ada' }, projects: [] });
  studio.teamProjectMembers.mockResolvedValue([member('ada'), member('bo'), member('cem')]);
  studio.teamActiveMemberRuns.mockResolvedValue({ runs: [] as TeamActiveMemberRunReport[], truncated: false, observedAt: at(0) });
  page(reports);
});

async function mount(workspaceId: string | undefined = 'team', language: LanguagePreference = 'de') {
  vi.useFakeTimers({ now });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', studio);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
  });
  const snapshot = { project: { id: 'garden' }, sessions: [], workflows: [], cards: [{ id: 'beds', title: 'Beds' }, { id: 'paths', title: 'Paths' }],
    agents: [{ id: 'codex', name: 'Codex', kind: 'codex' }] } as unknown as ProjectSnapshot;
  const render = (id = workspaceId) => act(async () => root.render(<UiLanguageContext.Provider value={language}><UsagePanel snapshot={snapshot} now={now} workspaceId={id}
    onOpenCard={openCard} onOpenSession={openSession} onOpenTeamRun={openTeamRun} onOpenWorkflow={vi.fn()} onShowAgent={vi.fn()} /></UiLanguageContext.Provider>));
  await render();
  return { render };
}

it('starts with the runs of this device and reads no team report until someone asks for it', async () => {
  await mount();
  expect([...runner()!.options].map(option => option.textContent)).toEqual(['Nur dieses Gerät', 'Alle im Team', 'Ada (du)', 'Bo', 'Cem']);
  expect(runner()!.value).toBe('');
  expect(runner()!.getAttribute('aria-label')).toBe('Ausgeführt von');
  expect(rows()).toEqual(['Beds']);
  expect(figure('tokens')).toBe('1.000');
  expect(coverage()).toBeUndefined();
  expect(studio.teamMemberRunEvents).not.toHaveBeenCalled();
});

it('never asks for a team in a project without one', async () => {
  await mount('');
  expect(studio.teamWorkspace).not.toHaveBeenCalled();
  expect(runner()).toBeNull();
});

it('has nothing to choose without a second member', async () => {
  studio.teamProjectMembers.mockResolvedValue([member('ada')]);
  await mount();
  expect(studio.teamProjectMembers).toHaveBeenCalledWith({ workspaceId: 'team', projectId: 'garden' });
  expect(runner()).toBeNull();
  expect(rows()).toEqual(['Beds']);
});

it('shows everything of this device when even the members cannot be read, and offers another try', async () => {
  studio.teamProjectMembers.mockRejectedValueOnce(new Error('offline'));
  await mount();
  expect(runner()).toBeNull();
  expect(rows()).toEqual(['Beds']);
  expect(find('.usage-team-missing')).toBeTruthy();
  await act(async () => find('.usage-team-missing button')!.click());
  expect(find('.usage-team-missing')).toBeNull();
  expect(runner()).toBeTruthy();
});

it('shows whose runs a team figure holds, and no figure that only one device knows', async () => {
  await mount();
  await choose(runner(), 'Alle im Team');
  expect(rows()).toEqual(['Beds Ada', 'Paths Bo', 'Beds Bo']);
  expect(coverage()).toBe('Läufe von 2 von 3 Mitgliedern · Ohne gemeldeten Lauf: Cem');
  expect(all('.usage-tile').map(tile => tile.dataset.measure)).toEqual(['runs', 'duration']);
  expect([figure('runs'), figure('duration')]).toEqual(['3', '45 min']);
  expect(all('.usage-runs th').map(cell => cell.textContent)).toEqual(['Start', 'Aufgabe', 'Ausgeführt von', 'Ergebnis', 'Laufzeit']);
  expect(all('.usage-breakdown th[scope=col]').map(cell => cell.textContent)).toEqual(['Ausgeführt von', 'Läufe', 'Laufzeit', 'Anteil']);
  for (const local of ['work', 'calls']) expect(find(`.usage-${local}`), local).toBeNull();
  expect(text()).toContain('Token, Schritte und Zeilen anderer bleiben auf ihren Geräten.');
  expect(text()).toContain('Deine Läufe auf diesem Gerät zählen mit');
  expect(text()).not.toMatch(/1\.000|gpt-large/);
});

it('filters by one person together with card, result and day', async () => {
  await mount();
  await choose(runner(), 'Bo');
  expect(rows()).toEqual(['Paths', 'Beds']);
  expect(coverage()).toBe('Läufe von 1 von 3 Mitgliedern');
  expect(all('.usage-tabs button').map(button => button.textContent)).toEqual(['Karte']);
  expect(text()).not.toContain('Deine Läufe auf diesem Gerät zählen mit');
  expect(runner()!.selectedOptions[0]!.textContent).toBe('Ausgeführt von: Bo (2)');
  await openFilters();
  await choose(find('.usage-filters select[aria-label="Ergebnis"]'), 'Fehlgeschlagen');
  expect(rows()).toEqual(['Paths']);
  await choose(find('.usage-filters select[aria-label="Ergebnis"]'), 'Ergebnis: alle');
  await choose(find('.usage-filters select[aria-label="Karte"]'), 'Beds');
  expect(rows()).toEqual(['Beds']);
  await act(async () => find('.usage-day:not(:disabled)')!.click());
  expect(find('.usage-readout')!.textContent).toMatch(/^Ausgewählt: 24\..* 1 Lauf$/);
  // Taking the filters back does not change whose runs are shown.
  await act(async () => find('.usage-filters button')!.click());
  expect(runner()!.value).toBe('bo');
  expect(document.activeElement).toBe(find('.usage-filters select'));
  expect(rows()).toEqual(['Paths', 'Beds']);
});

it('says so when a member has no reported run', async () => {
  await mount();
  await choose(runner(), 'Cem');
  expect(rows()).toEqual([]);
  expect(coverage()).toBe('Läufe von 0 von 3 Mitgliedern');
  expect(find('.usage-empty')!.textContent).toBe('In diesem Zeitraum lief kein Agent.');
});

it('compares the people and narrows the view to one of them', async () => {
  await mount();
  await choose(runner(), 'Alle im Team');
  const people = all('.usage-breakdown tbody tr');
  expect(people.map(row => [row.querySelector('.usage-group')!, ...row.querySelectorAll('td')].map(cell => cell.textContent!.replace(/\s/g, ' ')))).toEqual([
    ['Bo', '21 fehlgeschlagen', '40 min', '67 %'], ['Ada', '1', '5 min', '33 %']]);
  expect(all('.usage-legend li:not(.is-note)').map(item => item.textContent)).toEqual(['Bo2', 'Ada1']);
  await act(async () => people[0]!.querySelector<HTMLElement>('.usage-group')!.click());
  expect(runner()!.value).toBe('bo');
  expect(rows()).toEqual(['Paths', 'Beds']);
});

it('reads for the signed-in member only, and further back for a longer period', async () => {
  studio.teamMemberRunEvents.mockImplementation(async ({ beforeSequence }: { beforeSequence?: number }) => beforeSequence === undefined
    ? { events: reports.map(item => ({ ...item, sequence: item.sequence + 10 })), hasMore: true } : beforeSequence === 11 ? { events: [event(5, 'far', 'running', -60 * 24 * 8, 'bo')], hasMore: true }
      : { events: [], hasMore: false });
  await mount();
  await choose(runner(), 'Bo');
  expect(studio.teamMemberRunEvents.mock.calls.map(([input]) => [input.expectedMemberId, input.beforeSequence])).toEqual([['ada', undefined], ['ada', 11]]);
  expect(rows()).toHaveLength(2);
  await act(async () => all('.is-period button')[2]!.click());
  expect(rows()).toEqual(['Paths', 'Beds', 'Beds']);
  expect(find('.usage-limit')).toBeNull();
});

it('leads from every row to the evidence of exactly this run', async () => {
  await mount();
  await choose(runner(), 'Alle im Team');
  const open = all('.usage-run-open');
  expect(open.map(button => button.title)).toEqual(['Verlauf ansehen', 'Meldungen zum Lauf ansehen', 'Meldungen zum Lauf ansehen']);
  await act(async () => open[0]!.click());
  expect(openSession).toHaveBeenCalledWith('mine', open[0]);
  await act(async () => open[1]!.click());
  expect(openTeamRun).toHaveBeenCalledWith({ cardId: 'paths', runId: 'b2', memberId: 'ada' });
  expect(openCard).not.toHaveBeenCalled();
  await act(async () => find('.usage-run-card[aria-label="Zur Karte: Paths"]')!.click());
  expect(openCard).toHaveBeenCalledWith('paths');
});

it('sorts by person and by duration', async () => {
  await mount();
  await choose(runner(), 'Alle im Team');
  const sort = (key: string) => act(async () => find(`.usage-runs th.is-${key} button`)!.click());
  await sort('person');
  expect(rows()).toEqual(['Beds Ada', 'Paths Bo', 'Beds Bo']);
  expect(find('.usage-runs th.is-person')!.getAttribute('aria-sort')).toBe('ascending');
  await sort('duration');
  expect(rows()).toEqual(['Beds Bo', 'Paths Bo', 'Beds Ada']);
  // A column that the other view does not have cannot keep sorting it.
  await sort('person');
  await choose(runner(), 'Nur dieses');
  expect(find('.usage-runs th.is-start')!.getAttribute('aria-sort')).toBe('descending');
});

it('keeps people who left visible but does not count them as members', async () => {
  page([...reports, event(5, 'd1', 'running', -20, 'dora'), event(6, 'd1', 'succeeded', -10, 'dora')]);
  await mount();
  await choose(runner(), 'Alle im Team');
  expect(coverage()).toBe('Läufe von 2 von 3 Mitgliedern · Ohne gemeldeten Lauf: Cem · Nicht mehr im Projekt: Dora');
  await choose(runner(), 'Dora');
  expect(rows()).toEqual(['Beds']);
  expect(coverage()).toBe('Nicht mehr im Projekt: Dora');
});

it('names the loaded range when the period holds more reports than one read brings', async () => {
  studio.teamMemberRunEvents.mockImplementation(async ({ beforeSequence }: { beforeSequence?: number }) => ({ hasMore: true,
    events: [event((beforeSequence ?? 500) - 1, 'r' + (beforeSequence ?? 500), 'running', (beforeSequence ?? 500) - 500, 'bo')] }));
  await mount();
  await choose(runner(), 'Alle im Team');
  expect(studio.teamMemberRunEvents).toHaveBeenCalledTimes(11);
  expect(find('.usage-limit')!.textContent).toMatch(/^Geladen ab .+Ältere Meldungen laden$/);
  await act(async () => find('.usage-limit button')!.click());
  expect(studio.teamMemberRunEvents).toHaveBeenCalledTimes(22);
  expect(rows()).toHaveLength(6);
});

it('falls back to this device with a short note when the team cannot be read', async () => {
  studio.teamMemberRunEvents.mockRejectedValueOnce(new Error('offline'));
  await mount();
  await choose(runner(), 'Bo');
  expect(find('.usage-team-missing')!.textContent).toContain('Die Läufe des Teams sind gerade nicht abrufbar.');
  expect(rows()).toEqual(['Beds']);
  expect(figure('tokens')).toBe('1.000');
  await act(async () => find('.usage-team-missing button')!.click());
  expect(rows()).toEqual(['Paths', 'Beds']);
  expect(find('.usage-team-missing')).toBeNull();
});

it('keeps the figures through a short outage and drops them at once when access ends', async () => {
  await mount();
  await choose(runner(), 'Bo');
  studio.teamMemberRunEvents.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(rows()).toEqual(['Paths', 'Beds']);
  studio.teamMemberRunEvents.mockRejectedValueOnce(new Error('HTTP 403: access denied'));
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(find('.usage-team-missing')).toBeTruthy();
  expect(rows()).toEqual(['Beds']);
});

it('never carries runs from one team into another', async () => {
  const { render } = await mount();
  await choose(runner(), 'Bo');
  expect(rows()).toHaveLength(2);
  studio.teamWorkspace.mockReturnValue(new Promise(() => undefined));
  await render('other');
  expect(runner()).toBeNull();
  expect(rows()).toEqual(['Beds']);
});

it.each([['en', 'Runs by 2 of 3 members'], ['fr', 'Exécutions de 2 sur 3 membres'], ['zh-CN', '3 名成员中 2 名的运行'], ['ru', 'Запуски 2 из 3 участников']] as const)(
  'shows the coverage in %s', async (language, expected) => {
    await mount('team', language);
    await choose(runner(), { en: 'Everyone in the team', fr: 'Toute l’équipe', 'zh-CN': '团队所有成员', ru: 'Вся команда' }[language]);
    expect(coverage()).toContain(expected);
    expect(text()).not.toMatch(/Läufe|Mitglied|Gerät/);
  });

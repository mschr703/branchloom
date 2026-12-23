// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamMemberRunEvent } from '../../src/main/team-workspace';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { codexTokenUsage } from '../../src/shared/usage';
import { TeamProjectActivity } from '../../src/renderer/components/TeamProjectActivity';

const scope = { projectId: 'garden', workspaceId: 'team' };
const origin = Date.parse('2026-03-10T12:00:00Z');
const at = (seconds: number) => new Date(origin + 1000 * seconds).toISOString();
const card = (id: string, title: string) => ({
  id, title, columnId: 'work', priority: 'none' as const, planningArea: null, nextStep: null,
  runningSince: null, revision: 1, assigneeMemberId: null, plannedDueDate: null, completedAt: null, memberRun: null,
});
const board: CollaborativeTeamBoard = {
  cards: [card('beds', 'Beds'), card('paths', 'Paths')], observedAt: at(0), projectName: 'Garden',
  columns: [{ id: 'work', name: 'Work' }], recentMemberRuns: [], queueState: 'off', projectPauseState: 'active', truncated: false,
};
const ada = { actorId: 'ada', actorName: 'Ada' }, bo = { actorId: 'bo', actorName: 'Bo' };
const event = (sequence: number, runId: string, kind: TeamMemberRunEvent['kind'], seconds: number,
  extra: Partial<TeamMemberRunEvent> = ada): TeamMemberRunEvent => ({
  sequence, runId, kind, occurredAt: at(seconds), projectId: scope.projectId, cardId: 'beds', cardTitle: 'Beds', ...ada, ...extra,
});
const events = [
  event(11, 'a1', 'running', -7_200), event(12, 'a1', 'succeeded', -6_300),
  event(13, 'b1', 'running', -1_200, { ...bo, cardId: 'paths' }), event(14, 'b1', 'stop_requested', -900, { ...ada, cardId: 'paths' }),
  event(15, 'b1', 'failed', -600, { ...bo, cardId: 'paths' }),
  event(16, 'a2', 'succeeded', -60),
];

const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const text = () => document.body.textContent ?? '';
const click = (node: HTMLElement | null | undefined) => act(async () => { expect(node).toBeTruthy(); node!.click(); });
const choose = (selector: string, value: string) => act(async () => {
  const select = find(selector) as HTMLSelectElement;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
});
const rows = () => all('.tpa-table:not(.tpa-person-runs) tbody tr').map(row => [...row.children].map(cell => cell.textContent));

async function mount(reports = vi.fn().mockResolvedValue({ events, hasMore: false }), language: LanguagePreference = 'de', shown = board,
  members: Array<{ id: string; displayName: string }> | null = null) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2029-01-01T10:00:00Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    teamMemberRunEvents: reports,
    teamActiveMemberRuns: vi.fn().mockResolvedValue({ observedAt: at(0), runs: [], truncated: false }),
    teamManagerCoordination: vi.fn().mockResolvedValue({ ...scope, canAnalyze: false, canManage: false, groups: [], proposals: [], truncated: false }),
    localTeamUsage: vi.fn(),
  });
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  const onOpenCard = vi.fn();
  const render = (next = shown) => act(async () => {
    root.render(<UiLanguageContext.Provider value={language}>
      <TeamProjectActivity {...scope} memberId="ada" board={next} onOpenCard={onOpenCard} canStartAgent members={members} onReload={() => undefined} />
    </UiLanguageContext.Provider>);
  });
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    el.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  });
  await render();
  return { reports, render, onOpenCard };
}

it('shows runs, results and the known time for each person', async () => {
  await mount();
  expect(all('.tpa-people thead th').map(cell => cell.textContent)).toEqual(['Person', 'Läufe', 'Erfolg', 'Fehler', 'Offen', 'Laufzeit']);
  expect(rows()).toEqual([
    ['Ada', '2', '2', '0', '0', '15 min aus 1 von 2 Läufen'],
    ['Bo', '1', '0', '1', '0', '10 min'],
  ]);
});

it('filters timeline, reports and runs by the person who ran the agent and returns to everyone', async () => {
  const { onOpenCard } = await mount();
  expect(all('.tpa-worker option').map(option => option.textContent)).toEqual(['Alle', 'Ada', 'Bo']);
  await choose('.tpa-worker', 'bo');
  // The stop by Ada belongs to the run of Bo.
  expect(all('.tpa-event')).toHaveLength(3);
  expect(all('.tpa-tick')).toHaveLength(3);
  expect(text()).toContain('Stopp angefordert');
  expect(rows()).toEqual([['Bo', '1', '0', '1', '0', '10 min']]);
  expect(find('.tpa-person-runs')?.getAttribute('aria-label')).toBe('Läufe · Bo');
  expect(all('.tpa-person-runs tbody tr').map(row => [...row.children].map(cell => cell.textContent)))
    .toEqual([[expect.stringContaining('10.'), expect.stringMatching(/^\S+ Paths$/), 'Fehler', '10 min', 'Meldungen']]);
  await click(find('.tpa-person-runs tbody button'));
  expect(onOpenCard).toHaveBeenCalledWith('paths');
  await click(find('.tpa-results .tpa-reset'));
  expect((find('.tpa-worker') as HTMLSelectElement).value).toBe('');
  expect(all('.tpa-event')).toHaveLength(6);
  expect(find('.tpa-person-runs')).toBeNull();
});

it('chooses a person in the table and takes the choice back with the same button', async () => {
  await mount();
  all('.tpa-people tbody button')[0]!.focus();
  await click(all('.tpa-people tbody button')[0]);
  expect(document.activeElement).toBe(find('.tpa-people tbody button'));
  expect((find('.tpa-worker') as HTMLSelectElement).value).toBe('ada');
  expect(find('.tpa-people tbody button')?.getAttribute('aria-pressed')).toBe('true');
  // The end without a reported start has no run time, and nothing to sort by.
  expect(all('.tpa-person-runs tbody tr').map(row => row.children[3]?.textContent)).toEqual(['15 min', 'nicht erfasst']);
  await click(find('.tpa-people tbody button'));
  expect(rows()).toHaveLength(2);
});

it('says whose runs the figures hold, only when the members are known', async () => {
  const known = vi.fn().mockResolvedValue({ events, hasMore: false });
  await mount(known, 'de', board, [{ id: 'ada', displayName: 'Ada' }, { id: 'bo', displayName: 'Bo' }, { id: 'cem', displayName: 'Cem' }]);
  expect(find('.run-coverage')?.textContent).toBe('Läufe von 2 von 3 Mitgliedern · Ohne gemeldeten Lauf: Cem');
  await choose('.tpa-worker', 'bo');
  expect(find('.run-coverage')?.textContent).toBe('Läufe von 1 von 3 Mitgliedern');
});

it('shows no coverage while the members cannot be read', async () => {
  await mount();
  expect(rows()).toHaveLength(2);
  expect(find('.run-coverage')).toBeNull();
});

it('lists the runs of everyone on request and sorts them by each column', async () => {
  await mount();
  expect(find('.tpa-person-runs')).toBeNull();
  const toggle = () => find('.tpa-all-runs')!;
  expect([toggle().textContent, toggle().getAttribute('aria-expanded')]).toEqual(['Alle Läufe zeigen (3)', 'false']);
  await click(toggle());
  expect([toggle().textContent, toggle().getAttribute('aria-expanded')]).toEqual(['Läufe ausblenden', 'true']);
  const names = () => all('.tpa-person-runs tbody tr').map(row => row.children[2]!.textContent + ' ' + row.children[4]!.textContent);
  const head = (label: string) => all('.tpa-person-runs thead button').find(button => button.textContent === label)!;
  expect(all('.tpa-person-runs thead th').map(cell => cell.textContent)).toEqual(['Start', 'Karte', 'Person', 'Ergebnis', 'Laufzeit', 'Meldungen']);
  // A run without a reported start comes last, however new its result is.
  expect(names()).toEqual(['Bo 10 min', 'Ada 15 min', 'Ada nicht erfasst']);
  expect(find('.tpa-person-runs th[aria-sort]')!.textContent).toBe('Start');
  await click(head('Laufzeit'));
  expect(names()).toEqual(['Ada 15 min', 'Bo 10 min', 'Ada nicht erfasst']);
  await click(head('Laufzeit'));
  expect(names()).toEqual(['Bo 10 min', 'Ada 15 min', 'Ada nicht erfasst']);
  expect(find('.tpa-person-runs th[aria-sort]')!.getAttribute('aria-sort')).toBe('ascending');
  await click(head('Person'));
  expect(names()[2]).toBe('Bo 10 min');
  await click(head('Ergebnis'));
  expect(names()[2]).toBe('Bo 10 min');
});

it('leads from a run to exactly its reports', async () => {
  await mount();
  await choose('.tpa-worker', 'bo');
  const button = all('.tpa-person-runs tbody button').find(item => item.textContent === 'Meldungen')!;
  expect(button.getAttribute('aria-label')).toMatch(/^Meldungen · \S+ Paths · /);
  await choose('.tpa-worker', '');
  await click(find('.tpa-all-runs'));
  await click(all('.tpa-person-runs tbody tr').find(row => row.textContent!.includes('Paths'))!.querySelector<HTMLElement>('td:last-child button'));
  // Three reports belong to the run, also the stop by Ada. The rest of the history steps back.
  expect(all('.tpa-event')).toHaveLength(3);
  expect(find('.tpa-log-heading h3')?.textContent).toBe('Auswahl 3');
  expect(document.activeElement).toBe(find('.tpa-log-heading h3'));
  await click(find('.tpa-log-heading .tpa-reset'));
  expect(all('.tpa-event')).toHaveLength(6);
});

it('lists eight runs of a person first and starts over for the next person', async () => {
  const many = Array.from({ length: 10 }, (_, i) => [
    event(2 * i + 1, 'a' + i, 'succeeded', i - 100), event(2 * i + 2, 'b' + i, 'succeeded', i - 100, bo)]).flat();
  await mount(vi.fn().mockResolvedValue({ events: many, hasMore: false }));
  await choose('.tpa-worker', 'ada');
  expect(all('.tpa-person-runs tbody tr')).toHaveLength(8);
  await click(find('.tpa-people .tpa-more:not(.tpa-all-runs)'));
  expect(all('.tpa-person-runs tbody tr')).toHaveLength(10);
  expect(find('.tpa-people .tpa-more:not(.tpa-all-runs)')).toBeNull();
  await choose('.tpa-worker', 'bo');
  expect(all('.tpa-person-runs tbody tr')).toHaveLength(8);
});

it('applies the period to the runs by their reported start and steps aside for a search', async () => {
  await mount();
  await choose('.tpa-period', '1');
  expect(rows()).toEqual([
    ['Ada', '1', '1', '0', '0', 'nicht erfasst'],
    ['Bo', '1', '0', '1', '0', '10 min'],
  ]);
  await choose('.tpa-status', 'failed');
  expect(find('.tpa-people')).toBeNull();
});

it('needs no filter for a single person and drops a chosen person whose cards are gone', async () => {
  const { render } = await mount();
  await choose('.tpa-worker', 'bo');
  await render({ ...board, cards: [board.cards[0]!] });
  expect(find('.tpa-worker')).toBeNull();
  expect(text()).not.toContain('Bo');
  expect(rows()).toEqual([['Ada', '2', '2', '0', '0', '15 min aus 1 von 2 Läufen']]);
});

it('says when a reservation did not count and shows a run that the owner had to resolve', async () => {
  await mount(vi.fn().mockResolvedValue({ hasMore: false, events: [
    event(1, 'x', 'reserved', -500), event(2, 'x', 'expired', -400),
    event(3, 'y', 'running', -300), event(4, 'y', 'owner_resolved', -200, bo),
  ] }));
  expect(all('.tpa-people thead th').map(cell => cell.textContent)).toContain('Vom Owner geklärt');
  expect(rows()).toEqual([['Ada', '1', '0', '0', '0', '1', 'nicht erfasst']]);
  expect(text()).toContain('Reservierungen ohne gemeldeten Start, nicht mitgezählt: 1');
});

it('loads older reports on request, keeps them while new ones arrive and then says that everything is there', async () => {
  const older = [event(1, 'b0', 'running', -90_000, bo), event(2, 'b0', 'succeeded', -86_400, bo)];
  const reports = vi.fn().mockImplementation(async input => input.beforeSequence
    ? { events: older, hasMore: false } : { events, hasMore: true });
  await mount(reports);
  expect(text()).toContain('Geladen ab');
  await click(find('.tpa-older'));
  expect(reports).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: 'ada', beforeSequence: 11 });
  expect(rows()[1]).toEqual(['Bo', '2', '1', '1', '0', '1 h 10 min']);
  expect(find('.tpa-older')).toBeNull();
  expect(find('.tpa-since')?.textContent).toMatch(/^Geladen ab 09\.03\. .+Keine älteren Meldungen$/);
  expect(document.activeElement).toBe(find('.tpa-since'));
  reports.mockImplementation(async () => ({ events: [...events, event(17, 'a3', 'running', -30)].slice(1), hasMore: true }));
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(rows()).toEqual([
    ['Ada', '3', '2', '0', '1', '15 min aus 1 von 3 Läufen'],
    ['Bo', '2', '1', '1', '0', '1 h 10 min'],
  ]);
});

it('asks for local agent records in parts the app accepts when many older runs are loaded', async () => {
  const runs = Array.from({ length: 300 }, (_, i) => event(i + 1, 'run-' + (i + 1), 'succeeded', i - 1_000));
  await mount(vi.fn().mockImplementation(async ({ beforeSequence = 301 }) => ({
    events: runs.slice(Math.max(0, beforeSequence - 101), beforeSequence - 1), hasMore: beforeSequence > 101 })));
  const usage = vi.mocked(window.studio.localTeamUsage).mockImplementation(async ({ visibleRuns = [] }) => {
    if (visibleRuns.length > 250) throw new Error('Ungültige Anfrage für lokale Teamläufe.');
    return { truncated: false, runs: visibleRuns.map(runId => ({ runId, cardId: 'beds', context: null,
      tokens: codexTokenUsage(20, 10, 5) })) };
  });
  await click(find('.tpa-older'));
  await click(find('.tpa-older'));
  const input = find('.tpa-search input') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'codex');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(usage).toHaveBeenCalledTimes(2);
  expect(find('.tpa-results [role="status"]')?.textContent).toBe('Meldungen · 300 / 300');
});

it('keeps the view and offers another try when older reports fail, and clears it when access is gone', async () => {
  let failure = 'socket closed at 10.0.0.1';
  const reports = vi.fn().mockImplementation(async input => {
    if (input.beforeSequence) throw new Error(failure);
    return { events, hasMore: true };
  });
  await mount(reports);
  await click(find('.tpa-older'));
  expect(find('[role="alert"]')?.textContent).toBe('Ältere Meldungen konnten nicht geladen werden. Versuche es erneut.');
  expect(text()).not.toContain('10.0.0.1');
  expect(rows()).toHaveLength(2);
  failure = 'Team action is not permitted for this project.';
  await click(find('.tpa-older'));
  expect(text()).toContain('Projektzugriff nicht bestätigt');
  expect(text()).not.toContain('Ada');
});

it('rejects older reports of another project', async () => {
  await mount(vi.fn().mockImplementation(async input => input.beforeSequence
    ? { events: [event(1, 'x', 'running', -9_000, { projectId: 'other', actorId: 'cy', actorName: 'Cy' })], hasMore: false }
    : { events, hasMore: true }));
  await click(find('.tpa-older'));
  expect(text()).not.toContain('Cy');
  expect(find('[role="alert"]')).toBeTruthy();
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks the language of the app (%s)', async language => {
  await mount(vi.fn().mockResolvedValue({ hasMore: true, events: [...events, event(17, 'x', 'expired', -20)] }), language);
  await choose('.tpa-worker', 'ada');
  expect(find('.tpa-person-runs')).toBeTruthy();
  expect(text()).not.toMatch(/Läufe|Laufzeit|Ausgeführt|Erfolg|Fehler|Offen|erfasst|Geladen|Ältere|Reservierung/);
  expect(text()).not.toMatch(/\{\d\}|undefined/);
});

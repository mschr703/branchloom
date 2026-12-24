// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import type { UsageSession, UsageSessionPage } from '../../src/shared/usage';
import { UsagePanel } from '../../src/renderer/components/UsagePanel';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { previousUsagePage, previousUsageStart, projectUsage, runCost, usageGroups, usagePageOnDay } from '../../src/renderer/usage-data';

const now = new Date(2026, 10, 24, 15, 30).getTime();
const at = (month: number, day: number, hour: number, minute = 0) => new Date(2026, month - 1, day, hour, minute);
const million = (inputTokens: number, outputTokens = 0) => ({ inputTokens: inputTokens * 1_000_000, cachedInputTokens: 0, outputTokens: outputTokens * 1_000_000 });
function run(id: string, start: Date, more: Partial<UsageSession> = {}): UsageSession {
  return { id, cardId: `card-${id}`, cardTitle: id, agentId: 'codex', state: 'exited', startedAt: start.toISOString(),
    endedAt: new Date(start.getTime() + 30 * 60_000).toISOString(), exitCode: 0, origin: 'direct', workflowId: null, workflowName: null, ...more };
}
const model = (name: string, provider: 'claude' | 'codex' = 'claude') => ({ launch: { provider, model: name, effort: null } });
const page = (...sessions: UsageSession[]): UsageSessionPage => ({ truncated: false, sessions });

describe('bars of a period', () => {
  it('shows today by hour, a month by day and twelve weeks by week, ending today', () => {
    const runs = page(run('early', at(11, 24, 0, 5)), run('late', at(11, 24, 15)), run('last week', at(11, 17, 23)), run('first', at(9, 2, 0)), run('before', at(9, 1, 23)));
    const counted = (period: 1 | 7 | 30 | 84) => projectUsage(runs, now, period).days.filter(day => day.runs).map(day => [day.key, day.runs]);
    expect([1, 7, 30, 84].map(period => projectUsage(runs, now, period as 1).days.length)).toEqual([24, 7, 30, 12]);
    expect(counted(1)).toEqual([['2026-11-24T00', 1], ['2026-11-24T15', 1]]);
    expect(counted(7)).toEqual([['2026-11-24', 2]]);
    expect(counted(30)).toEqual([['2026-11-17', 1], ['2026-11-24', 2]]);
    // The last week holds 18 to 24 November.
    expect(counted(84)).toEqual([['2026-09-02', 1], ['2026-11-11', 1], ['2026-11-18', 2]]);
    expect(usagePageOnDay(runs, '2026-11-18', now, 84).sessions.map(item => item.id)).toEqual(['early', 'late']);
    expect(usagePageOnDay(runs, '2026-11-24T15', now, 1).sessions.map(item => item.id)).toEqual(['late']);
  });

  it('compares with the same stretch before, up to the same time of day', () => {
    const runs = page(run('now', at(11, 24, 9)), run('yesterday morning', at(11, 23, 9)), run('yesterday evening', at(11, 23, 20)), run('older', at(11, 22, 9)));
    expect(previousUsageStart(now, 1)).toEqual(at(11, 23, 0));
    expect(previousUsagePage(runs, now, 1)!.sessions.map(item => item.id)).toEqual(['yesterday morning']);
    expect(previousUsageStart(now, 84)).toEqual(at(6, 10, 0));
    // What was not read cannot be compared.
    expect(previousUsagePage({ ...runs, truncated: true }, now, 1)).toBeNull();
  });
});

describe('cost of runs', () => {
  it('takes the amount of the program first, then the list price, and otherwise nothing', () => {
    expect(runCost(run('reported', at(11, 24, 9), { ...model('claude-opus-5-6'), tokens: million(1), reportedCost: 3 }))).toEqual({ usd: 3, reported: true });
    expect(runCost(run('priced', at(11, 24, 9), { ...model('claude-opus-5-6'), tokens: million(1) }))).toEqual({ usd: 4, reported: false });
    for (const more of [{ ...model('opus'), tokens: million(1) }, model('claude-opus-5-6'), { tokens: million(1) }])
      expect(runCost(run('unknown', at(11, 24, 9), more))).toBeNull();
  });

  it('adds up by group and puts groups without a figure last', () => {
    const runs = page(run('a', at(11, 24, 9), { ...model('claude-opus-5-6'), tokens: million(1) }), run('b', at(11, 23, 9), { ...model('claude-opus-5-6'), tokens: million(1), reportedCost: 1 }),
      run('c', at(11, 24, 9), { ...model('gpt-6.2-sol', 'codex'), tokens: million(4) }), run('d', at(11, 24, 9)));
    expect(projectUsage(runs, now, 7).cost).toEqual({ runs: 3, usd: 13, reportedRuns: 1 });
    const groups = usageGroups(runs, item => item.launch?.model ?? '', now, 7, 'cost');
    expect(groups.map(group => [group.value, group.cost?.usd])).toEqual([['gpt-6.2-sol', 8], ['claude-opus-5-6', 5], ['', undefined]]);
    expect([...groups[1]!.bars].map(([key, bar]) => [key, bar.cost?.usd])).toEqual([['2026-11-24', 4], ['2026-11-23', 1]]);
  });
});

const sessions = [
  run('Beds', at(11, 24, 9), { ...model('claude-opus-5-6'), tokens: million(1), reportedCost: 6 }),
  run('Paths', at(11, 23, 9), { ...model('gpt-6.2-sol', 'codex'), tokens: million(2), agentId: 'second' }),
  run('Fence', at(11, 22, 9), { exitCode: 1 }),
  run('Older', at(11, 15, 9), { ...model('claude-opus-5-6'), tokens: million(1) }),
];
const other = [run('Menu', at(11, 24, 10), { ...model('gpt-6.2-sol', 'codex'), tokens: million(5), cardId: 'menu' })];

async function mount({ language = 'de' as LanguagePreference, usageSessions = vi.fn(async ({ projectId }: { projectId: string; since: string }) => page(...projectId === 'garden' ? sessions : other)) } = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ now, toFake: ['Date'] });
  vi.stubGlobal('studio', { usageSessions, projects: async () => [{ id: 'garden', name: 'Garden' }, { id: 'kitchen', name: 'Kitchen' }] });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
  const spies = { onOpenCard: vi.fn(), onOpenSession: vi.fn(), onOpenWorkflow: vi.fn(), onShowAgent: vi.fn() };
  const snapshot = { project: { id: 'garden' }, sessions: [], workflows: [], cards: [{ id: 'card-Beds' }, { id: 'card-Paths' }],
    agents: [{ id: 'codex', name: 'Codex', kind: 'codex' }, { id: 'second', name: 'Second', kind: 'codex' }] } as unknown as ProjectSnapshot;
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><UsagePanel snapshot={snapshot} now={now} {...spies} /></UiLanguageContext.Provider>));
  const all = <T extends HTMLElement>(selector: string) => [...host.querySelectorAll<T>(selector)];
  const click = (element: HTMLElement) => act(async () => element.click());
  const press = (selector: string, label: string) => click(all(selector).find(item => item.textContent === label)!);
  const plain = (value: string | null | undefined) => (value ?? '').replace(/\s/g, ' ');
  return { host, all, click, press, plain, usageSessions, ...spies,
    tile: (key: string) => host.querySelector<HTMLElement>(`[data-measure="${key}"]`)!,
    table: () => all('.usage-breakdown tbody tr').map(row => [row.querySelector('.usage-group')!, ...row.querySelectorAll('td')].map(cell => plain(cell.textContent))) };
}

describe('the usage view', () => {
  it('starts with the figures of a week and what changed since the week before', async () => {
    const { tile, plain, all, usageSessions } = await mount();
    expect(usageSessions).toHaveBeenCalledWith({ projectId: 'garden', since: at(11, 11, 0).toISOString() });
    // 3 Mio. against 1 Mio., 6 + 4 dollars against 4
    expect(plain(tile('tokens').textContent)).toBe('Token3 Mio.+200 % zum Zeitraum davorAus 2 von 3 Läufen');
    expect(plain(tile('cost').textContent)).toBe('Listenpreis10,00 $+150 % zum Zeitraum davorAus 2 von 3 Läufen');
    expect(plain(tile('runs').textContent)).toBe('Läufe3+200 % zum Zeitraum davor1 fehlgeschlagen');
    expect(plain(tile('duration').textContent)).toBe('Laufzeit1 h 30 min+200 % zum Zeitraum davor');
    expect(all('.usage-method')[0]!.hasAttribute('open')).toBe(false);
    expect(all('.usage-method')[0]!.textContent).toContain('Bei 1 davon stammt der Betrag von Claude Code selbst');
    expect(all('.usage-method')[0]!.textContent).toContain('Mit einem Abo zahlst du nicht pro Lauf.');
  });

  it('takes the runs apart by model and lets a row narrow everything', async () => {
    const { table, all, click, tile, plain, host } = await mount();
    expect(table()).toEqual([['gpt-6.2-sol', '1', '2 Mio.', '4,00 $', '30 min', '67 %'], ['claude-opus-5-6', '1', '1 Mio.', '6,00 $', '30 min', '33 %'],
      ['Nicht angegeben', '11 fehlgeschlagen', '– Nicht erfasst', '– Nicht erfasst', '30 min', '– Nicht erfasst']]);
    const colours = () => Object.fromEntries(all('.usage-legend li:not(.is-note)').map(item => [item.querySelector('span')!.textContent, item.querySelector('i')!.dataset.slot]));
    expect(colours()).toEqual({ 'gpt-6.2-sol': '1', 'claude-opus-5-6': '2', 'Nicht angegeben': '3' });
    await click(tile('cost'));
    // The dearer model moves up and keeps its colour.
    expect(table().map(row => row[0])).toEqual(['claude-opus-5-6', 'gpt-6.2-sol', 'Nicht angegeben']);
    expect(colours()).toMatchObject({ 'gpt-6.2-sol': '1', 'claude-opus-5-6': '2' });
    await click(all('.usage-group')[0]!);
    expect(plain(tile('cost').querySelector('strong')!.textContent)).toBe('6,00 $');
    expect(all('.usage-run-open')).toHaveLength(1);
    expect(host.querySelector('.usage-filter-toggle')!.textContent).toBe('Filter (1)');
    expect(all('.usage-group')[0]!.getAttribute('aria-pressed')).toBe('true');
    await click(all('.usage-group')[0]!);
    expect(all('.usage-run-open')).toHaveLength(3);
  });

  it('leads from a group to its agent, card or nothing', async () => {
    const { press, click, all, onShowAgent, onOpenCard } = await mount();
    expect(all('.usage-group-open')).toHaveLength(0);
    await press('.usage-tabs button', 'Agent');
    await click(all('.usage-group-open')[0]!);
    expect(onShowAgent).toHaveBeenCalledWith('second', 7);
    await press('.usage-tabs button', 'Karte');
    // The card of the third run is gone.
    expect(all('.usage-group-open').map(button => button.getAttribute('aria-label'))).toEqual(['Paths öffnen', 'Beds öffnen']);
    await click(all('.usage-group-open')[1]!);
    expect(onOpenCard).toHaveBeenCalledWith('card-Beds');
  });

  it('reads further back for twelve weeks and by hour for today', async () => {
    const { press, all, usageSessions, tile, plain } = await mount();
    await press('.is-period button', '12 Wochen');
    expect(usageSessions).toHaveBeenLastCalledWith({ projectId: 'garden', since: at(6, 10, 0).toISOString() });
    expect(all('.usage-day')).toHaveLength(12);
    expect(all('.usage-day').at(-1)!.getAttribute('aria-label')).toMatch(/^18\.11\. bis 24\.11\.: 3\.000\.000 Token/);
    await press('.is-period button', 'Heute');
    expect(all('.usage-day')).toHaveLength(24);
    expect(plain(tile('tokens').textContent)).toContain('-50 % zu gestern um diese Zeit');
  });

  it('adds up all projects, names each run’s project and opens only runs of this one', async () => {
    const { press, table, all, plain, tile, usageSessions } = await mount();
    await press('.usage-switch button', 'Alle Projekte');
    expect(usageSessions.mock.calls.map(([input]) => input.projectId)).toEqual(['garden', 'garden', 'kitchen']);
    expect(plain(tile('tokens').querySelector('strong')!.textContent)).toBe('8 Mio.');
    expect(table().map(row => row.slice(0, 3))).toEqual([['Kitchen', '1', '5 Mio.'], ['Garden', '31 fehlgeschlagen', '3 Mio.']]);
    expect(all('.usage-run-name').map(item => item.textContent)).toEqual(['Menu']);
    expect(all('.usage-recent-row')[0]!.textContent).toContain('Kitchen · ');
    await act(async () => all('.usage-group')[0]!.click());
    expect(all('.usage-recent-row')).toHaveLength(1);
    // A filter by project ends with the view of all projects.
    await press('.usage-switch button', 'Dieses Projekt');
    expect(all('.usage-recent-row')).toHaveLength(3);
  });

  it('shows no partial sum when one project cannot be read, and tries again', async () => {
    let fails = true;
    const { press, host, table } = await mount({ usageSessions: vi.fn(async ({ projectId }: { projectId: string; since: string }) => {
      if (projectId === 'kitchen' && fails) throw new Error('private path');
      return page(...projectId === 'garden' ? sessions : other);
    }) });
    await press('.usage-switch button', 'Alle Projekte');
    expect(host.querySelector('[role=alert]')!.textContent).not.toContain('private path');
    expect(host.querySelector('.usage-tiles')).toBeNull();
    fails = false;
    await act(async () => host.querySelector<HTMLButtonElement>('[role=alert] button')!.click());
    expect(table()).toHaveLength(2);
  });

  it.each([['en', 'List price$10.00+150% on the period beforeFrom 2 of 3 runs'], ['fr', 'Prix catalogue10,00 $+150 % par rapport à la période précédenteSur 2 des 3 exécutions'],
    ['zh-CN', '标价$10.00较上一时段 +150%来自 2/3 次运行'], ['ru', 'Цена по тарифу10,00 $+150 % к прошлому периодуПо 2 из 3 запусков']] as const)('reads in %s', async (language, cost) => {
    const { tile, plain, host } = await mount({ language });
    expect(plain(tile('cost').textContent)).toBe(cost);
    expect(host.textContent).not.toMatch(/Läufe|Nicht erfasst|Zeitraum/);
  });
});

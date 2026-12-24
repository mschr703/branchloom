// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import type { CodexTokenUsage, UsageSession, UsageSessionPage } from '../../src/shared/usage';
import { axisTop, projectUsage, tokensPerHour, usagePageOnDay } from '../../src/renderer/usage-data';
import { UsagePanel } from '../../src/renderer/components/UsagePanel';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const now = new Date(2026, 10, 24, 18, 0).getTime();
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).toISOString();
function run(id: string, start: string, end: string | null, tokens?: CodexTokenUsage, more: Partial<UsageSession> = {}): UsageSession {
  return { id, cardId: `card-${id}`, cardTitle: `Aufgabe ${id}`, agentId: 'codex', state: end ? 'exited' : 'running', startedAt: start,
    endedAt: end, exitCode: end ? 0 : null, origin: 'direct', workflowId: null, workflowName: null, ...(tokens ? { tokens } : {}), ...more };
}
const used = (inputTokens: number, cachedInputTokens: number | null, outputTokens: number): CodexTokenUsage =>
  ({ inputTokens, cachedInputTokens, outputTokens });

/** Worked out by hand:
 * 24.11.: full 1000 (600 cached) + 200 in 30 min, second 500 (cache unknown) + 100 in 30 min, one run without a reading.
 *         1,800 tokens from 2 of 3 runs. 1,800 in one hour of running time.
 * 23.11.: one run without a reading. 22.11.: a measured zero over 10 minutes.
 * 21.11.: 300 tokens, end missing, so there is no time to divide by. */
const full = run('full', at(24, 9), at(24, 9, 30), used(1000, 600, 200));
const page: UsageSessionPage = { truncated: false, sessions: [
  full,
  run('split', at(24, 10), at(24, 10, 30), used(500, null, 100), { agentId: 'second' }),
  run('silent', at(24, 11), at(24, 12)),
  run('missing', at(23, 9), at(23, 9, 5)),
  run('zero', at(22, 9), at(22, 9, 10), used(0, 0, 0)),
  run('endless', at(21, 9), null, used(250, 50, 50), { state: 'stopped' }),
] };

const delivered: UsageSessionPage = { ...page, sessions: [full, ...page.sessions] };

describe('usage over time', () => {
  it('counts tokens per day once, and keeps a measured zero apart from a missing reading', () => {
    const days = new Map(projectUsage(delivered, now, 7).days.map(day => [day.key, day]));
    expect(days.get('2026-11-24')).toMatchObject({ runs: 3, tokens: { measuredRuns: 2, inputTokens: 1500, outputTokens: 300,
      cachedInputTokens: 600, uncachedInputTokens: 400 } });
    expect(days.get('2026-11-23')).toMatchObject({ runs: 1 });
    expect(days.get('2026-11-23')!.tokens).toBeUndefined();
    expect(days.get('2026-11-22')!.tokens).toMatchObject({ measuredRuns: 1, inputTokens: 0, outputTokens: 0 });
    expect(days.get('2026-11-20')).toMatchObject({ runs: 0 });
  });

  it('divides tokens only by the known running time of the same runs', () => {
    const usage = projectUsage(delivered, now, 7);
    const day = (key: string) => usage.days.find(item => item.key === key)!;
    expect(day('2026-11-24').rate).toEqual({ runs: 2, tokens: 1800, durationMs: 60 * 60_000 });
    expect(tokensPerHour(day('2026-11-24').rate)).toBe(1800);
    expect(day('2026-11-23').rate).toBeUndefined();
    expect(tokensPerHour(day('2026-11-22').rate)).toBe(0);
    expect(tokensPerHour(day('2026-11-21').rate)).toBeNull();
    // 1,800 tokens in 60 minutes plus 0 tokens in 10 minutes.
    expect(usage.rate).toEqual({ runs: 3, tokens: 1800, durationMs: 70 * 60_000 });
    expect(tokensPerHour(usage.rate)).toBe(1543);
    expect(tokensPerHour({ runs: 1, tokens: 900, durationMs: 59_000 })).toBeNull();
  });

  it('marks days it could not load instead of showing them as empty', () => {
    const cut = projectUsage({ truncated: true, sessions: page.sessions.slice(0, 4) }, now, 7).days;
    expect(cut.map(day => day.loaded)).toEqual(['none', 'none', 'none', 'none', 'none', 'part', 'all']);
    expect(projectUsage(page, now, 7).days.every(day => day.loaded === 'all')).toBe(true);
  });

  it('narrows the page to one local day', () => {
    expect(usagePageOnDay(page, '2026-11-24', now).sessions.map(item => item.id)).toEqual(['full', 'split', 'silent']);
    expect(usagePageOnDay(page, '2026-11-20', now).sessions).toEqual([]);
    const cut = { ...page, truncated: true };
    expect(usagePageOnDay(cut, '2026-11-24', now).truncated).toBe(false);
    expect(usagePageOnDay(cut, '2026-11-21', now).truncated).toBe(true);
  });

  it('ends the axis on a round number that is never below the highest day', () => {
    expect([0, 1, 3, 7, 11, 1800, 1_234_567].map(axisTop)).toEqual([1, 1, 4, 8, 20, 2000, 2_000_000]);
  });
});

const work = (commands: number, fileChanges: number, tools: number, subagents: number, cacheWriteTokens: number | null = null, partial = false) =>
  ({ commands, fileChanges, tools, subagents, cacheWriteTokens, partial });

describe('work per run', () => {
  it('adds up counted work, keeps a counted zero and says how many runs were counted', () => {
    const sessions = [{ ...full, work: work(12, 3, 4, 1, 30) }, { ...page.sessions[1]!, work: work(0, 0, 0, 0, 0) },
      { ...page.sessions[3]!, work: work(5, 1, 0, 2, null, true) }, page.sessions[2]!];
    const usage = projectUsage({ truncated: false, sessions: [sessions[0]!, ...sessions] }, now, 7);
    expect(usage.work).toEqual({ countedRuns: 3, partialRuns: 1, commands: 17, fileChanges: 4, tools: 4, subagents: 3,
      cacheWriteRuns: 2, cacheWriteTokens: 30 });
    expect(projectUsage(page, now, 7).work).toBeUndefined();
  });
});

describe('usage history in the panel', () => {
  let host: HTMLDivElement;
  let root: Root;
  const snapshot = { project: { id: 'project' }, sessions: [], workflows: [],
    agents: [{ id: 'codex', name: 'Codex', kind: 'codex' }, { id: 'second', name: 'Zweiter', kind: 'codex' }],
    cards: page.sessions.map(item => ({ id: item.cardId })) } as unknown as ProjectSnapshot;
  const render = (language: 'de' | 'en' = 'de', shown = snapshot, read = async () => page) => {
    vi.stubGlobal('studio', { usageSessions: vi.fn(read) });
    return act(async () => root.render(<UiLanguageContext.Provider value={language}>
      <UsagePanel snapshot={shown} now={now} onOpenCard={vi.fn()} onOpenWorkflow={vi.fn()} onShowAgent={vi.fn()} onOpenSession={vi.fn()} />
    </UiLanguageContext.Provider>));
  };
  const text = (selector: string) => host.querySelector(selector)?.textContent ?? '';
  const measure = (key: string) => host.querySelector<HTMLButtonElement>(`.usage-tile[data-measure="${key}"]`)!;
  const figures = () => Object.fromEntries([...host.querySelectorAll('.usage-work dl > div')]
    .map(item => [item.querySelector('dt')!.textContent, item.querySelector('dd')!.textContent]));
  const day = (key: string) => host.querySelector<HTMLButtonElement>(`.usage-day[data-day="${key}"]`)!;
  const click = (element: HTMLElement) => act(async () => element.click());
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

  it('starts with tokens and switches the chart with a tile, naming the coverage each time', async () => {
    await render();
    expect(measure('tokens').getAttribute('aria-pressed')).toBe('true');
    expect(measure('tokens').textContent).toMatch(/^Token2\.100.*Aus 4 von 6 Läufen$/);
    expect(day('2026-11-24').getAttribute('aria-label')).toMatch(/1\.800 Token.*2 von 3/);
    expect(day('2026-11-23').getAttribute('aria-label')).toContain('Nicht erfasst');
    expect(day('2026-11-23').querySelector('.is-missing')).not.toBeNull();
    expect(day('2026-11-22').getAttribute('aria-label')).toContain('0 Token');
    expect(day('2026-11-22').querySelector('.is-missing')).toBeNull();
    await click(measure('runs'));
    expect(day('2026-11-24').getAttribute('aria-label')).toContain('3 Läufe');
    await click(measure('rate'));
    expect(day('2026-11-24').getAttribute('aria-label')).toMatch(/1\.800 Token pro Stunde.*1 h/);
    expect(day('2026-11-21').getAttribute('aria-label')).toContain('Nicht erfasst');
    await click(measure('duration'));
    // 30 + 30 + 60 minutes
    expect(day('2026-11-24').getAttribute('aria-label')).toContain('Laufzeit 2 h');
    expect(day('2026-11-21').getAttribute('aria-label')).toContain('Nicht erfasst');
  });

  it('shows each kind of token on its own, adding up to the total', async () => {
    await render();
    // 600 cached + 600 new + 500 without a cache reading + 350 output = 2,100
    expect(figures()).toMatchObject({ 'Neue Eingabe': '600', 'Aus Cache gelesen': '650', 'Eingabe ohne Cache-Angabe': '500', Ausgabe: '350',
      'In Cache geschrieben': 'Nicht erfasst' });
    expect(text('.usage-method')).toContain('Läufe mit Messwert: 4 von 6.');
  });

  it('never shows a price without a known model', async () => {
    await render();
    expect(measure('cost').textContent).toContain('Nicht erfasst');
    expect(host.querySelector('.usage-panel')!.textContent).not.toMatch(/[\d.,]+ [€$]/);
    expect(text('.usage-method')).toContain('Ohne Listenpreis: 6.');
  });

  it('shows counted work with its coverage, a lower bound where events were lost, and never guesses compactions', async () => {
    const sessions = page.sessions.map(item => item.id === 'full' ? { ...item, work: work(12, 3, 4, 1, 30) }
      : item.id === 'missing' ? { ...item, work: work(5, 0, 0, 0, null, true) } : item);
    await render('de', snapshot, async () => ({ ...page, sessions }));
    expect(figures()).toMatchObject({ Befehle: 'mindestens 17', Dateiänderungen: 'mindestens 3', Werkzeugaufrufe: 'mindestens 4',
      Unteragenten: 'mindestens 1', 'In Cache geschrieben': '30' });
    expect(text('.usage-method')).toContain('Gezählte Läufe: 2 von 6.');
    expect(text('.usage-method')).toContain('Zusammenfassungen des Gesprächs meldet kein Agentenprogramm');
    await click(day('2026-11-24'));
    expect(figures()).toMatchObject({ Befehle: '12', Unteragenten: '1' });
    expect(text('.usage-recent')).toContain('Befehle: 12 · Dateiänderungen: 3 · Werkzeugaufrufe: 4 · Unteragenten: 1');
    await click(day('2026-11-22'));
    expect(figures()).toMatchObject({ Befehle: 'Nicht erfasst', Werkzeugaufrufe: 'Nicht erfasst' });
  });

  it('filters figures, breakdown and runs by the chosen day and returns to the whole period', async () => {
    await render();
    const groups = () => [...host.querySelectorAll('.usage-breakdown tbody tr')];
    await click([...host.querySelectorAll<HTMLButtonElement>('.usage-tabs button')].find(item => item.textContent === 'Karte')!);
    expect(groups()).toHaveLength(6);
    await click(day('2026-11-23'));
    expect(day('2026-11-23').getAttribute('aria-pressed')).toBe('true');
    expect(measure('runs').querySelector('strong')!.textContent).toBe('1');
    expect(measure('tokens').querySelector('strong')!.textContent).toBe('Nicht erfasst');
    expect([...host.querySelectorAll('.usage-recent-row')]).toHaveLength(1);
    expect(text('.usage-recent')).toContain('Aufgabe missing');
    expect(groups()).toHaveLength(1);
    await click(host.querySelector<HTMLButtonElement>('.usage-selection button')!);
    expect(host.querySelector('.usage-selection button')).toBeNull();
    expect(groups()).toHaveLength(6);
    expect(document.activeElement).toBe(day('2026-11-23'));
  });

  it('keeps one day in the tab order and moves with the arrow keys between days with runs', async () => {
    await render();
    const press = (key: string) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
    const stops = [...host.querySelectorAll<HTMLButtonElement>('.usage-day')].filter(item => item.tabIndex === 0);
    expect(stops.map(item => item.dataset.day)).toEqual(['2026-11-24']);
    expect(day('2026-11-20').disabled).toBe(true);
    stops[0]!.focus();
    await press('ArrowLeft');
    expect((document.activeElement as HTMLElement).dataset.day).toBe('2026-11-23');
    expect(text('.usage-readout')).toContain('23.11.');
    await press('Home');
    expect((document.activeElement as HTMLElement).dataset.day).toBe('2026-11-21');
    await press('End');
    expect((document.activeElement as HTMLElement).dataset.day).toBe('2026-11-24');
  });

  it('drops the chosen day when the period changes', async () => {
    await render();
    await click(day('2026-11-23'));
    await click([...host.querySelectorAll<HTMLButtonElement>('.is-period button')].find(item => item.textContent === '30 Tage')!);
    expect(host.querySelector('.usage-selection button')).toBeNull();
    expect(host.querySelectorAll('.usage-day')).toHaveLength(30);
  });

  it('keeps the chosen day and the figures in place while a finished run is being read', async () => {
    await render();
    await click(day('2026-11-23'));
    let answer!: (value: UsageSessionPage) => void;
    const changed = { ...snapshot, sessions: [{ id: 'new', state: 'exited', endedAt: at(23, 10) }] } as unknown as ProjectSnapshot;
    await render('de', changed, () => new Promise(resolve => { answer = resolve; }));
    expect(day('2026-11-23').getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('.usage-load-state')).toBeNull();
    await act(async () => answer({ ...page, sessions: [...page.sessions, run('new', at(23, 9, 50), at(23, 10))] }));
    expect(host.querySelectorAll('.usage-recent-row')).toHaveLength(2);
  });

  it('reads the same figures in English', async () => {
    await render('en');
    await click(measure('rate'));
    expect(day('2026-11-24').getAttribute('aria-label')).toContain('1,800 tokens per hour');
    expect(figures()).toMatchObject({ 'Written to cache': 'Not recorded' });
  });
});

// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import type { UsageSession } from '../../src/shared/usage';
import { ActivityView } from '../../src/renderer/components/ActivityView';
import { UsagePanel } from '../../src/renderer/components/UsagePanel';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const now = Date.parse('2026-11-24T12:00:00.000Z');
const work = (commands: number, partial = false) => ({ commands, fileChanges: 2, tools: 1, subagents: 0, cacheWriteTokens: null, partial });
const run = (id: string, startedAt: string, more: Partial<UsageSession>): UsageSession => ({ id, cardId: `card-${id}`, cardTitle: id,
  agentId: 'codex', state: 'exited', startedAt, endedAt: null, exitCode: 0, origin: 'direct', workflowId: null, workflowName: null, ...more });
const sessions: UsageSession[] = [
  run('Review login', '2026-11-24T10:00:00.000Z', { endedAt: '2026-11-24T10:03:00.000Z', origin: 'workflow', workflowId: 'flow', workflowName: 'Prüfrunde',
    tokens: { inputTokens: 900, cachedInputTokens: 100, outputTokens: 100 }, work: work(4),
    launch: { provider: 'codex', model: 'gpt-large', effort: 'high' } }),
  run('Removed task', '2026-11-24T09:00:00.000Z', { agentId: 'missing', state: 'stopped', exitCode: null, origin: 'unknown' }),
  run('Broken build', '2026-11-24T08:00:00.000Z', { endedAt: '2026-11-24T09:30:00.000Z', exitCode: 1, agentId: 'claude',
    launch: { provider: 'claude', model: 'sonnet', effort: null } }),
  run('Small fix', '2026-11-24T07:00:00.000Z', { endedAt: '2026-11-24T07:01:00.000Z', work: work(20, true),
    tokens: { inputTokens: 5000, cachedInputTokens: null, outputTokens: 0 }, launch: { provider: 'codex', model: 'gpt-small', effort: 'low' } }),
];

describe('runs behind the usage figures', () => {
  let host: HTMLDivElement;
  let root: Root;
  const openCard = vi.fn();
  const openSession = vi.fn();
  const render = (page = sessions, language: 'de' | 'en' = 'de') => {
    vi.stubGlobal('studio', { usageSessions: async () => ({ sessions: page, truncated: false }) });
    const snapshot = { project: { id: 'project' }, sessions: [], workflows: [], cards: [{ id: 'card-Review login' }, { id: 'card-Broken build' }],
      agents: [{ id: 'codex', name: 'Codex', kind: 'codex' }, { id: 'claude', name: 'Prüfer', kind: 'claude' }] } as unknown as ProjectSnapshot;
    return act(async () => root.render(<UiLanguageContext.Provider value={language}><UsagePanel snapshot={snapshot} now={now}
      onOpenCard={openCard} onOpenSession={openSession} onOpenWorkflow={vi.fn()} onShowAgent={vi.fn()} /></UiLanguageContext.Provider>));
  };
  const rows = () => [...host.querySelectorAll<HTMLElement>('.usage-recent-row')];
  const titles = () => rows().map(row => row.querySelector('.usage-run-open')!.firstChild!.textContent);
  const cell = (title: string, name: string) => rows()[titles().indexOf(title)]!.querySelector(`.is-${name}`)!.textContent;
  const head = (name: string) => host.querySelector<HTMLElement>(`.usage-runs th.is-${name}`)!;
  const sortBy = (name: string) => act(async () => head(name).querySelector('button')!.click());
  const openFilters = () => act(async () => host.querySelector<HTMLButtonElement>('.usage-filter-toggle')!.click());
  const filter = (label: string) => host.querySelector<HTMLSelectElement>(`.usage-filters select[aria-label="${label}"]`);
  const choices = (label: string) => [...filter(label)!.options].map(option => option.textContent);
  const choose = (label: string, text: string) => act(async () => {
    const select = filter(label)!;
    select.value = [...select.options].find(option => option.textContent!.startsWith(text))!.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    openCard.mockClear(); openSession.mockClear();
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

  it('shows source, outcome and figures of every run and never fills in a missing one', async () => {
    await render();
    expect(titles()).toEqual(['Review login', 'Removed task', 'Broken build', 'Small fix']);
    expect(cell('Review login', 'task')).toContain('Codex · gpt-large · high · Workflow');
    expect(cell('Review login', 'outcome')).toBe('Erfolgreich beendet');
    expect(cell('Review login', 'tokens')).toBe('1.000');
    expect(cell('Review login', 'steps')).toBe('7 (Befehle: 4 · Dateiänderungen: 2 · Werkzeugaufrufe: 1 · Unteragenten: 0)');
    expect(cell('Small fix', 'steps')).toContain('mindestens 23');
    expect(cell('Removed task', 'task')).toContain('Entfernter Agent · Startweg ungeklärt');
    expect([cell('Removed task', 'duration'), cell('Removed task', 'tokens'), cell('Removed task', 'steps')])
      .toEqual(['Zeit unbekannt', 'Nicht erfasst', 'Nicht erfasst']);
  });

  it('leads from every row to its stored run, and to the card only while it exists', async () => {
    await render();
    expect(host.querySelectorAll('.usage-run-card')).toHaveLength(2);
    const opener = rows()[1]!.querySelector<HTMLButtonElement>('.usage-run-open')!;
    await act(async () => opener.click());
    expect(openSession).toHaveBeenCalledWith('Removed task', opener);
    expect(openCard).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('.usage-run-card[aria-label="Zur Karte: Review login"]')!.click());
    expect(openCard).toHaveBeenCalledWith('card-Review login');
  });

  it('sorts by each column in both directions and keeps runs without a reading at the end', async () => {
    await render();
    expect(head('start').getAttribute('aria-sort')).toBe('descending');
    await sortBy('tokens');
    expect(titles()).toEqual(['Small fix', 'Review login', 'Removed task', 'Broken build']);
    expect([head('start').getAttribute('aria-sort'), head('tokens').getAttribute('aria-sort')]).toEqual([null, 'descending']);
    await sortBy('tokens');
    expect(titles()).toEqual(['Review login', 'Small fix', 'Removed task', 'Broken build']);
    expect(head('tokens').getAttribute('aria-sort')).toBe('ascending');
    await sortBy('duration');
    expect(titles()).toEqual(['Broken build', 'Review login', 'Small fix', 'Removed task']);
    await sortBy('task');
    expect(titles()).toEqual(['Broken build', 'Removed task', 'Review login', 'Small fix']);
  });

  it('narrows every figure with a filter and offers only values that still occur', async () => {
    await render();
    expect(host.querySelector('.usage-filters')).toBeNull();
    await openFilters();
    expect(choices('Anbieter')).toEqual(['Anbieter: alle', 'Codex (2)', 'Claude Code (1)', 'Nicht erfasst (1)']);
    expect(choices('Workflow')).toEqual(['Workflow: alle', 'Ohne Workflow (3)', 'Prüfrunde (1)']);
    await choose('Anbieter', 'Codex');
    expect(titles()).toEqual(['Review login', 'Small fix']);
    // A closed list still says what it filters.
    expect(filter('Anbieter')!.selectedOptions[0]!.textContent).toBe('Anbieter: Codex (2)');
    expect(host.querySelector('[data-measure="runs"] strong')!.textContent).toBe('2');
    expect(host.querySelector('[data-measure="tokens"] strong')!.textContent).toBe('6.000');
    expect(choices('Modell')).toEqual(['Modell: alle', 'gpt-large (1)', 'gpt-small (1)']);
    await choose('Denkstufe', 'low');
    expect(titles()).toEqual(['Small fix']);
    await act(async () => host.querySelector<HTMLButtonElement>('.usage-filters button')!.click());
    expect(rows()).toHaveLength(4);
    expect(document.activeElement).toBe(host.querySelector('.usage-filters select'));
    await choose('Modell', 'Nicht angegeben');
    expect(titles()).toEqual(['Removed task']);
  });

  it('hides filters that offer no choice', async () => {
    await render([sessions[0]!]);
    await openFilters();
    expect(host.querySelector('.usage-filters')).toBeNull();
    expect(host.querySelector('.usage-panel')!.textContent).toContain('In diesem Zeitraum gibt es nichts zu unterscheiden.');
  });

  it('shows more runs on request, starting with the first ones of the chosen order', async () => {
    await render(Array.from({ length: 30 }, (_, index) => run(`Lauf ${index}`, new Date(now - index * 60_000).toISOString(), {})), 'en');
    const first = rows().length;
    expect(first).toBeLessThan(30);
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Show more runs')!.click());
    expect(rows().length).toBeGreaterThan(first);
    expect(titles()[0]).toBe('Lauf 0');
  });

  it('opens the stored output of an older run from the table and returns to the same row', async () => {
    const run = { ...sessions[3]!, output: 'Fertig, 3 Tests grün.' };
    const sessionForProject = vi.fn(async () => run);
    vi.stubGlobal('studio', { usageSessions: async () => ({ sessions, truncated: false }), sessionForProject });
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    vi.useFakeTimers({ now, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      const snapshot = { project: { id: 'project' }, sessions: [], workflows: [], cards: [], agents: [], columns: [], notes: [] } as unknown as ProjectSnapshot;
      await act(async () => root.render(<UiLanguageContext.Provider value="de">
        <ActivityView section="usage" snapshot={snapshot} onOpenCard={openCard} onOpenWorkflow={vi.fn()} /></UiLanguageContext.Provider>));
      await openFilters();
      await choose('Denkstufe', 'low');
      const opener = rows()[0]!.querySelector<HTMLButtonElement>('.usage-run-open')!;
      await act(async () => opener.click());
      expect(sessionForProject).toHaveBeenCalledWith({ projectId: 'project', sessionId: 'Small fix' });
      expect(document.querySelector('.activity-transcript-output')!.textContent).toContain('3 Tests grün');
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        vi.advanceTimersByTime(10);
      });
      expect(document.querySelector('.activity-transcript-output')).toBeNull();
      expect(titles()).toEqual(['Small fix']);
      expect(document.activeElement).toBe(opener);
    } finally { vi.useRealTimers(); vi.restoreAllMocks(); }
  });
});

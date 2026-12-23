// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import type { UsageSession } from '../../src/shared/usage';
import { UsagePanel } from '../../src/renderer/components/UsagePanel';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { projectUsage } from '../../src/renderer/usage-data';

const now = Date.parse('2026-11-24T12:00:00.000Z');
const minutes = (count: number) => count * 60_000;
const run = (id: string, length: number | null, time?: UsageSession['time']): UsageSession => ({ id, cardId: `card-${id}`, cardTitle: id, agentId: 'codex',
  state: length === null ? 'running' : 'exited', startedAt: '2026-11-24T08:00:00.000Z',
  endedAt: length === null ? null : new Date(Date.parse('2026-11-24T08:00:00.000Z') + minutes(length)).toISOString(),
  exitCode: length === null ? null : 0, origin: 'direct', workflowId: null, workflowName: null, ...(time ? { time } : {}) });
const single = run('single', 20, { activeMs: minutes(20), waitingMs: 0, questions: 0 });
const asked = run('asked', 60, { activeMs: minutes(35), waitingMs: minutes(25), questions: 3 });
const terminal = run('terminal', 120, { activeMs: null, waitingMs: minutes(5), questions: 1 });

describe('average working and waiting time', () => {
  let host: HTMLDivElement;
  let root: Root;
  const render = (sessions: UsageSession[], language: 'de' | 'en' = 'de') => {
    vi.stubGlobal('studio', { usageSessions: async () => ({ sessions, truncated: false }) });
    const snapshot = { project: { id: 'project' }, sessions: [], workflows: [], cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex' }] } as unknown as ProjectSnapshot;
    return act(async () => root.render(<UiLanguageContext.Provider value={language}><UsagePanel snapshot={snapshot} now={now}
      onOpenCard={vi.fn()} onOpenSession={vi.fn()} onOpenWorkflow={vi.fn()} onShowAgent={vi.fn()} /></UiLanguageContext.Provider>));
  };
  const figures = () => [...host.querySelectorAll('.usage-time dl > div')].map(item => [...item.children].map(part => part.textContent));
  const duration = (title: string) => [...host.querySelectorAll('.usage-recent-row')]
    .find(row => row.querySelector('.usage-run-open')!.firstChild!.textContent === title)!.querySelector('td.is-duration')!;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

  it('adds up only runs whose working or waiting time is proven', () => {
    const sum = (...sessions: UsageSession[]) => projectUsage({ truncated: false, sessions }, [], now, 7);
    const usage = sum(single, single, asked, terminal, run('older', 90), run('open', null));
    expect(usage.time).toEqual({ measuredRuns: 3, activeRuns: 2, activeMs: minutes(55), waitingRuns: 2, waitingMs: minutes(30) });
    // The total running time stays a figure of its own: 20 + 60 + 120 + 90 minutes and 4 hours still open.
    expect(usage.knownDurationMs).toBe(minutes(290 + 240));
    expect(sum(run('older', 90)).time).toBeUndefined();
  });

  it('shows both averages with the runs behind them', async () => {
    await render([single, asked, terminal, run('older', 90)]);
    // (20 + 35) / 2 and (25 + 5) / 2 minutes
    expect(figures()).toEqual([['Durchschnittlich aktiv', '27 min', 'Einzelläufe: 2'], ['Durchschnittlich auf Antwort gewartet', '15 min', 'Läufe mit Fragen: 2']]);
    expect(host.querySelector('.usage-time')!.textContent).toContain('Messbare Läufe: 3 von 4');
    expect(duration('asked').querySelector('small')!.textContent).toBe('davon 25 min gewartet');
    expect(duration('single').querySelector('small')).toBeNull();
    expect(duration('older').textContent).toBe('1 h 30 min');
  });

  it('keeps no question apart from no measurement', async () => {
    await render([single]);
    expect(figures()).toEqual([['Durchschnittlich aktiv', '20 min', 'Einzelläufe: 1'], ['Durchschnittlich auf Antwort gewartet', 'Keine Frage erfasst']]);
  });

  it('says what is missing when no run can be measured', async () => {
    await render([run('older', 90)], 'en');
    expect(figures()).toEqual([['Active on average', 'Not recorded'], ['Average wait for an answer', 'No question recorded']]);
    expect(host.querySelector('.usage-time')!.textContent).toContain('Measurable runs: 0 of 1');
  });
});

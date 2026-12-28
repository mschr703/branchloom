// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import type { ModelCall, ModelCallPurpose, UsageSession } from '../../src/shared/usage';
import { UsagePanel } from '../../src/renderer/components/UsagePanel';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { modelCallTotals } from '../../src/renderer/usage-data';

const now = Date.parse('2026-11-24T12:00:00.000Z');
const call = (purpose: ModelCallPurpose, day: number, tokens?: [number, number | null, number], completed = true): ModelCall => ({ purpose, completed,
  startedAt: `2026-11-${day}T09:00:00.000Z`, durationMs: 4_000,
  ...(tokens ? { tokens: { inputTokens: tokens[0], cachedInputTokens: tokens[1], outputTokens: tokens[2] } } : {}) });
const calls = [call('manager', 24, [1000, 400, 100]), call('manager', 24), call('manager', 23, [500, null, 50]), call('ideas', 23, undefined, false), call('manager', 10, [9, 9, 9])];
const run = (id: string, agentId: string, day: number): UsageSession => ({ id, cardId: `card-${id}`, cardTitle: id, agentId, state: 'exited', startedAt: `2026-11-${day}T08:00:00.000Z`,
  endedAt: `2026-11-${day}T08:10:00.000Z`, exitCode: 0, origin: 'direct', workflowId: null, workflowName: null,
  tokens: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 } });

describe('model calls beside the runs', () => {
  let host: HTMLDivElement;
  let root: Root;
  const render = (list: ModelCall[] | undefined, language: 'de' | 'en' = 'de') => {
    vi.stubGlobal('studio', { usageSessions: async () => ({ sessions: [run('one', 'codex', 24), run('two', 'claude', 23)], truncated: false, calls: list }) });
    const snapshot = { project: { id: 'project' }, sessions: [], workflows: [], cards: [],
      agents: [{ id: 'codex', name: 'Codex', kind: 'codex' }, { id: 'claude', name: 'Prüfer', kind: 'claude' }] } as unknown as ProjectSnapshot;
    return act(async () => root.render(<UiLanguageContext.Provider value={language}><UsagePanel snapshot={snapshot} now={now}
      onOpenCard={vi.fn()} onOpenSession={vi.fn()} onOpenWorkflow={vi.fn()} onShowAgent={vi.fn()} /></UiLanguageContext.Provider>));
  };
  const figures = () => [...host.querySelectorAll('.usage-calls dl > div')].map(item => [...item.children].map(part => part.textContent));
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

  it('adds up calls of the period by purpose and keeps missing readings apart', () => {
    expect(modelCallTotals(calls, now, 7)).toEqual([
      { purpose: 'manager', calls: 3, failed: 0, tokens: { measuredRuns: 2, inputTokens: 1500, outputTokens: 150, cacheReportedRuns: 1, cachedInputTokens: 400, uncachedInputTokens: 600 } },
      { purpose: 'ideas', calls: 1, failed: 1 },
    ]);
    expect(modelCallTotals(calls, now, 7, '2026-11-23')).toMatchObject([{ purpose: 'manager', calls: 1 }, { purpose: 'ideas', calls: 1 }]);
    expect(modelCallTotals(calls, now, 30)).toMatchObject([{ calls: 4 }, { calls: 1 }]);
  });

  it('shows them on their own and never inside the figures of the runs', async () => {
    await render(calls);
    expect(figures()).toEqual([['Manager', '3', '1.650 Token'], ['Ideenraum', '1', 'Token nicht erfasst · 1 fehlgeschlagen']]);
    expect(host.querySelector('[data-measure="tokens"] strong')!.textContent).toBe('30');
    expect(host.querySelector('[data-measure="runs"] strong')!.textContent).toBe('2');
    expect(host.querySelector('.usage-method')!.textContent).toContain('Sie gehören zu keinem Lauf und fehlen deshalb in allen Zahlen darüber.');
  });

  it('follows the chosen day and steps back while a filter narrows the runs', async () => {
    await render(calls);
    await act(async () => host.querySelector<HTMLButtonElement>('.usage-day[data-day="2026-11-24"]')!.click());
    expect(figures()).toEqual([['Manager', '2', '1.100 Token']]);
    // Without model information these calls and runs share the same unknown model.
    // Selecting a known agent must exclude calls with no agent.
    await act(async () => host.querySelectorAll<HTMLButtonElement>('.usage-breakdown .usage-tabs button')[1]!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('.usage-breakdown .usage-group')!.click());
    expect(figures()).toEqual([]);
    expect(host.querySelector('.usage-method')!.textContent).not.toContain('Manager');
  });

  it('takes no room when nothing was recorded', async () => {
    await render([], 'en');
    expect(host.querySelector('.usage-calls')).toBeNull();
    expect(host.querySelector('.usage-method')!.textContent).not.toContain('Manager');
  });
});

// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocalTeamUsagePage, UsageSession } from '../../src/shared/usage';
import type { ProjectSnapshot } from '../../src/shared/types';
import { projectUsage, usageGroups } from '../../src/renderer/usage-data';
import { LocalTeamUsage } from '../../src/renderer/components/LocalTeamUsage';
import { UsageWork } from '../../src/renderer/components/UsageDetails';
import { UsagePanel } from '../../src/renderer/components/UsagePanel';

const now = Date.parse('2026-01-15T12:00:00Z');
const tokens = { inputTokens: 1400, cachedInputTokens: 1250, outputTokens: 18 };
const session: UsageSession = { id: 'one', agentId: 'codex', cardId: 'card', cardTitle: 'Synthetic',
  startedAt: new Date(now - 1000).toISOString(), endedAt: new Date(now).toISOString(), state: 'exited',
  exitCode: 0, origin: 'direct', workflowName: null, workflowId: null, tokens };
const other: UsageSession = { ...session, cardId: 'other', cardTitle: 'Another', id: 'two', tokens: undefined };
const local = { cardId: 'card', runId: 'run', tokens, context: {
  addedCharacters: 333, sourceCount: 2, omittedCharacters: 42, omittedSources: 1 } };
const scope = { workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'member' };

const original = Object.getOwnPropertyDescriptor(window, 'studio');
function mount(api: Partial<typeof window.studio>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(window, 'studio', { value: api, configurable: true });
  const host = document.createElement('div');
  document.body.append(host);
  return { host, root: createRoot(host) };
}
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  if (original) Object.defineProperty(window, 'studio', original);
  else Reflect.deleteProperty(window, 'studio');
});

describe('reported tokens in Activity and team views', () => {
  it('counts unique sessions in range by project and card, never adding cache twice or inventing a missing split', () => {
    const partial = { ...session, id: 'three', tokens: { inputTokens: 60, cachedInputTokens: null, outputTokens: 2 } };
    const page = { sessions: [session, session, other, partial, { ...session, id: 'old', startedAt: '2025-12-01T10:00:00Z' }],
      truncated: false };
    const usage = projectUsage(page, now, 7);
    expect(usage.runs).toBe(3);
    expect(usage.tokens).toEqual({ measuredRuns: 2, inputTokens: 1460, outputTokens: 20,
      cacheReportedRuns: 1, cachedInputTokens: 1250, uncachedInputTokens: 150 });
    const cards = new Map(usageGroups(page, run => run.cardId, now, 7, 'tokens').map(group => [group.value, group.tokens]));
    expect(cards.get('card')).toEqual(usage.tokens);
    expect([cards.has('other'), cards.get('other')]).toEqual([true, undefined]);
    const figures = (value: typeof usage) => {
      const box = document.createElement('div');
      box.innerHTML = renderToStaticMarkup(<UsageWork usage={value} />);
      return [...box.querySelectorAll('dl > div')].slice(0, 5).map(item => [item.querySelector('dt')!.textContent, item.querySelector('dd')!.textContent]);
    };
    // 150 + 1,250 + 60 + 20 = 1,480
    expect(figures(usage)).toEqual([['Neue Eingabe', '150'], ['Aus Cache gelesen', '1.250'], ['In Cache geschrieben', 'Nicht erfasst'],
      ['Eingabe ohne Cache-Angabe', '60'], ['Ausgabe', '20']]);
    expect(figures(projectUsage({ ...page, sessions: [other] }, now, 7)).slice(0, 4)).toEqual([['Neue Eingabe', 'Nicht erfasst'], ['Aus Cache gelesen', 'Nicht erfasst'],
      ['In Cache geschrieben', 'Nicht erfasst'], ['Ausgabe', 'Nicht erfasst']]);
  });

  it('links local token measurements and separate memory excerpt lengths to their own card only', async () => {
    const usageSessions = vi.fn(async () => ({ sessions: [{ ...session, memory: { sources: 1, excerptCharacters: 232 } }, other],
      truncated: false }));
    const { host, root } = mount({ usageSessions });
    const snapshot = { project: { id: 'project' }, sessions: [], agents: [], workflows: [],
      cards: [{ id: 'card' }, { id: 'other' }] } as unknown as ProjectSnapshot;
    const onOpenCard = vi.fn();
    try {
      await act(async () => root.render(<UsagePanel snapshot={snapshot} now={now} onOpenCard={onOpenCard}
        onOpenWorkflow={vi.fn()} onShowAgent={vi.fn()} onOpenSession={vi.fn()} />));
      expect(host.querySelector('[data-measure="tokens"] strong')?.textContent).toBe('1.418');
      await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.usage-tabs button')].find(button => button.textContent === 'Karte')!.click());
      const rows = [...host.querySelectorAll<HTMLElement>('.usage-breakdown tbody tr')];
      const measured = rows.find(row => row.textContent?.includes('Synthetic'))!;
      expect(measured.querySelector('[data-label="Token"]')!.textContent).toBe('1.418');
      expect(rows.find(row => row.textContent?.includes('Another'))?.querySelector('[data-label="Token"]')!.textContent).toContain('Nicht erfasst');
      expect(host.querySelector('.usage-runs')?.textContent).toContain('232 Zeichen');
      measured.querySelector<HTMLButtonElement>('.usage-group-open')!.click();
      expect(onOpenCard).toHaveBeenCalledWith('card');
    } finally { await act(async () => root.unmount()); }
  });

  it('distinguishes a missing project duration from a recorded run that took under a second', async () => {
    const usageSessions = vi.fn()
      .mockResolvedValueOnce({ sessions: [{ ...session, endedAt: null }], truncated: false })
      .mockResolvedValueOnce({ sessions: [{ ...session, endedAt: session.startedAt }], truncated: false });
    const { host, root } = mount({ usageSessions });
    const snapshot = { project: { id: 'project' }, sessions: [], agents: [], workflows: [], cards: [] } as unknown as ProjectSnapshot;
    const total = () => host.querySelector('[data-measure="duration"] strong')?.textContent;
    try {
      await act(async () => root.render(<UsagePanel snapshot={snapshot} now={now}
        onOpenCard={vi.fn()} onOpenWorkflow={vi.fn()} onShowAgent={vi.fn()} onOpenSession={vi.fn()} />));
      expect(total()).toBe('Nicht erfasst');
      await act(async () => host.querySelector<HTMLButtonElement>('.is-period button:last-child')!.click());
      expect(total()).toBe('0 s');
    } finally { await act(async () => root.unmount()); }
  });

  it('keeps team scope, source counts and stale responses separate during a member switch', async () => {
    let finish!: (page: LocalTeamUsagePage) => void;
    const pending = new Promise<LocalTeamUsagePage>(resolve => { finish = resolve; });
    const localTeamUsage = vi.fn().mockResolvedValueOnce({ runs: [local], truncated: false })
      .mockReturnValueOnce(pending).mockResolvedValueOnce({ runs: [], truncated: false });
    const { host, root } = mount({ localTeamUsage });
    try {
      await act(async () => root.render(<LocalTeamUsage {...scope} cardTitles={new Map([['card', 'Calendar']])} />));
      expect(host.textContent).toContain('1.418 Token');
      expect(host.textContent).toContain('Calendar');
      await act(async () => root.render(<LocalTeamUsage {...scope} cardId="card" runId="run" />));
      expect(host.textContent).not.toContain('1.418 Token');
      await act(async () => root.render(<LocalTeamUsage {...scope} expectedMemberId="new" cardId="card" runId="run" />));
      await act(async () => finish({ runs: [local], truncated: false }));
      expect(host.textContent).not.toContain('1.418 Token');
      expect(host.textContent).toContain('Kein lokaler Beleg');
      expect(localTeamUsage).toHaveBeenLastCalledWith({ ...scope, expectedMemberId: 'new', cardId: 'card', runId: 'run' });
    } finally { await act(async () => root.unmount()); }
  });

  it('refreshes an open run only for its own state changes, including completion before the board updates', async () => {
    vi.useFakeTimers();
    const localTeamUsage = vi.fn().mockResolvedValueOnce({ runs: [{ ...local, tokens: null }], truncated: false })
      .mockResolvedValueOnce({ runs: [{ ...local, context: { addedCharacters: 0, promptCharacters: 1140 } }], truncated: false });
    const off = vi.fn();
    const onTeamMemberWorkerEvent = vi.fn(() => off);
    const { host, root } = mount({ localTeamUsage, onTeamMemberWorkerEvent });
    const event = { workspaceId: scope.workspaceId, projectId: scope.projectId, actorId: scope.expectedMemberId,
      runId: 'run', cardId: 'card', type: 'state', data: 'private' };
    try {
      await act(async () => root.render(<LocalTeamUsage {...scope} cardId="card" runId="run" refreshKey="running" />));
      expect(host.textContent).toContain('Tokenverbrauch unbekannt');
      const receive = (onTeamMemberWorkerEvent.mock.calls[0] as unknown as [(event: object) => void])[0];
      await act(async () => {
        receive({ ...event, actorId: 'other' });
        receive({ ...event, runId: 'other' });
        receive({ ...event, type: 'raw' });
        receive({ ...event, type: 'output' });
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(localTeamUsage).toHaveBeenCalledOnce();
      await act(async () => {
        receive(event); receive(event);
        await vi.advanceTimersByTimeAsync(120);
      });
      expect(localTeamUsage).toHaveBeenCalledTimes(2);
      expect(host.textContent).toContain('1.418 Token');
      expect(host.textContent).toContain('Korrekturauftrag · 1.140 Zeichen insgesamt');
      expect(host.textContent).not.toMatch(/Zusatzkontext|private/);
    } finally {
      await act(async () => root.unmount());
      vi.useRealTimers();
    }
    expect(off).toHaveBeenCalledOnce();
  });

  it('shows a real zero and missing cache, with separate context counts and no token saving claim', async () => {
    const localTeamUsage = vi.fn().mockRejectedValueOnce(new Error('private'))
      .mockResolvedValueOnce({ runs: [{ ...local, tokens: { inputTokens: 0, outputTokens: 0, cachedInputTokens: null } }], truncated: false });
    const { host, root } = mount({ localTeamUsage });
    try {
      await act(async () => root.render(<LocalTeamUsage {...scope} cardId="card" runId="run" />));
      expect(host.textContent).toContain('Erneut laden');
      expect(host.textContent).not.toContain('private');
      await act(async () => host.querySelector('button')!.click());
      expect(host.textContent).toContain('0 Token');
      expect(host.textContent).toContain('Cache unbekannt');
      expect(host.textContent).toContain('333 Zeichen');
      expect(host.textContent).toContain('42 Zeichen');
      expect(host.textContent).not.toMatch(/Token gespart|Kostenersparnis/);
    } finally { await act(async () => root.unmount()); }
  });

  it('lists what one own run got at its start, by name and size', async () => {
    const run = { ...local, context: { addedCharacters: 0 }, startPackage: { characters: 1_250, left: [{ id: 'split' as const, reason: 'chosen' as const }],
      parts: [{ id: 'title' as const, characters: 40 }, { id: 'criteria' as const, characters: 300, count: 2 }] } };
    const localTeamUsage = vi.fn(async () => ({ runs: [run], truncated: false }));
    const { host, root } = mount({ localTeamUsage });
    try {
      await act(async () => root.render(<LocalTeamUsage {...scope} cardId="card" runId="run" />));
      expect(host.textContent).toContain('Mitgegeben: Titel und Abnahmekriterien (2) · 1.250 Zeichen. Nicht dabei: Teil einer größeren Karte (abgewählt).');
      // An empty agreement next to the whole text would only confuse.
      expect(host.textContent).not.toContain('Zusatzkontext');
      localTeamUsage.mockResolvedValue({ runs: [{ ...run, context: { addedCharacters: 90 } }], truncated: false });
      await act(async () => root.render(<LocalTeamUsage {...scope} cardId="card" runId="run" refreshKey="2" />));
      expect(host.textContent).toContain('Zusatzkontext beim Start · 90 Zeichen');
    } finally { await act(async () => root.unmount()); }
  });
});

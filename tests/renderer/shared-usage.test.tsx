// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { TeamMemberRunEvent } from '../../src/main/team-workspace';
import { SharedUsagePanel } from '../../src/renderer/components/SharedUsagePanel';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { LocalTeamUsagePage } from '../../src/shared/usage';

const now = Date.parse('2026-11-24T12:00:00.000Z');
const at = (minutes: number) => new Date(now + 60_000 * minutes).toISOString();
const names: Record<string, string> = { ada: 'Ada', bo: 'Bo' };
const event = (sequence: number, runId: string, kind: TeamMemberRunEvent['kind'], minutes: number, actorId: string, cardId = 'beds'): TeamMemberRunEvent =>
  ({ sequence, runId, kind, occurredAt: at(minutes), projectId: 'garden', cardId, cardTitle: cardId, actorId, actorName: names[actorId]! });
const reports = [event(1, 'a1', 'running', -120, 'ada'), event(2, 'a1', 'succeeded', -90, 'ada'), event(3, 'b1', 'running', -60, 'bo', 'paths'), event(4, 'b1', 'failed', -50, 'bo', 'paths')];
const tokens = { inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0 };
const launch = { provider: 'claude' as const, model: 'claude-opus-5-6', effort: 'high', reportedCost: 3.5 };
const receipts: LocalTeamUsagePage = { truncated: false, runs: [
  { cardId: 'beds', runId: 'a1', tokens, launch },
  // A receipt of the own device never answers for somebody else, even if the numbers of the runs met.
  { cardId: 'paths', runId: 'b1', tokens, launch },
] };
const studio = { teamWorkspace: vi.fn(), teamProjectMembers: vi.fn(), teamMemberRunEvents: vi.fn(), teamActiveMemberRuns: vi.fn(), localTeamUsage: vi.fn() };
const openCard = vi.fn(), openTeamRun = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  studio.teamWorkspace.mockResolvedValue({ member: { id: 'ada' }, projects: [] });
  studio.teamProjectMembers.mockResolvedValue(['ada', 'bo'].map(id => ({ id, displayName: names[id]!, role: 'developer', roleRevision: 1, projectAccess: 'edit' })));
  studio.teamActiveMemberRuns.mockResolvedValue({ runs: [], truncated: false, observedAt: at(0) });
  studio.teamMemberRunEvents.mockResolvedValue({ events: reports, hasMore: false });
  studio.localTeamUsage.mockResolvedValue(receipts);
});

async function mount({ language = 'de' as LanguagePreference, canStartAgent = true } = {}) {
  vi.useFakeTimers({ now });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', studio);
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><SharedUsagePanel workspaceId="team" projectId="garden" memberId="ada" canStartAgent={canStartAgent}
    cards={[{ id: 'beds', title: 'Beds' }, { id: 'paths', title: 'Paths' }]} onOpenCard={openCard} onOpenTeamRun={openTeamRun} /></UiLanguageContext.Provider>));
  const all = <T extends HTMLElement>(selector: string) => [...host.querySelectorAll<T>(selector)];
  const text = (selector: string) => all(selector).map(item => (item.textContent ?? '').replace(/\s/g, ' '));
  return { host, all, text, choose: (value: string) => act(async () => {
    const select = host.querySelector<HTMLSelectElement>('.usage-runner')!;
    select.value = value; select.dispatchEvent(new Event('change', { bubbles: true }));
  }) };
}

it('shows everybody’s runs first, with nothing that only one device can know', async () => {
  const { all, text, host } = await mount();
  expect([...host.querySelector<HTMLSelectElement>('.usage-runner')!.options].map(option => option.textContent)).toEqual(['Alle im Team', 'Ada (du) (1)', 'Bo (1)']);
  expect(all('.usage-tile').map(tile => tile.dataset.measure)).toEqual(['runs', 'duration']);
  expect(text('.usage-group')).toEqual(['Ada', 'Bo']);
  expect(text('.run-coverage')).toEqual(['Läufe von 2 von 2 Mitgliedern']);
  expect(host.textContent).not.toMatch(/Mio\.|claude-opus|\$/);
  await act(async () => all('.usage-run-open')[0]!.click());
  expect(openTeamRun).toHaveBeenCalledWith({ cardId: 'paths', runId: 'b1', memberId: 'ada' });
});

it('adds the own tokens, model and price only for the own runs', async () => {
  const { all, text, choose, host } = await mount();
  await choose('ada');
  expect(studio.localTeamUsage).toHaveBeenCalledWith({ workspaceId: 'team', projectId: 'garden', expectedMemberId: 'ada' });
  expect(text('[data-measure="tokens"] strong')).toEqual(['1 Mio.']);
  expect(text('[data-measure="cost"] strong')).toEqual(['3,50 $']);
  expect(text('.usage-tabs button')).toEqual(['Modell', 'Karte', 'Denkstufe']);
  expect(text('.usage-group')).toEqual(['claude-opus-5-6']);
  expect(text('.usage-runs th')).toEqual(['Start', 'Aufgabe', 'Ergebnis', 'Laufzeit', 'Token', 'Listenpreis']);
  expect(text('.usage-method dt')).toEqual(['Läufe', 'Token', 'Listenpreis', 'Token pro Stunde']);
  await choose('bo');
  expect(all('.usage-tile').map(tile => tile.dataset.measure)).toEqual(['runs', 'duration']);
  expect(host.textContent).not.toMatch(/Mio\.|claude-opus|\$/);
});

it('estimates the list price where the program names no amount, with the tokens written to the cache at their own price', async () => {
  studio.localTeamUsage.mockResolvedValue({ truncated: false, runs: [{ cardId: 'beds', runId: 'a1', tokens, launch: { provider: 'codex', model: 'gpt-6.2-sol', effort: null, reportedCost: null, cacheWriteTokens: 400_000 } }] });
  const { text, choose } = await mount();
  await choose('ada');
  // 0.6 Mio. × 2 + 0.4 Mio. × 2.50
  expect(text('[data-measure="cost"] strong')).toEqual(['2,20 $']);
});

it('does not ask for receipts without the right to run agents, and stays complete when they cannot be read', async () => {
  await mount({ canStartAgent: false });
  expect(studio.localTeamUsage).not.toHaveBeenCalled();
  studio.localTeamUsage.mockRejectedValue(new Error('private'));
  const { text, choose, host } = await mount();
  await choose('ada');
  expect(text('[data-measure="runs"] strong')).toEqual(['1']);
  expect(text('[data-measure="tokens"] strong')).toEqual(['Nicht erfasst']);
  expect(host.textContent).not.toContain('private');
});

it('says when the reports cannot be read and loads them on request', async () => {
  studio.teamMemberRunEvents.mockRejectedValueOnce(new Error('offline'));
  const { host, text } = await mount();
  expect(host.querySelector('.usage-tiles')).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('[role=alert] button')!.click());
  expect(text('[data-measure="runs"] strong')).toEqual(['2']);
});

it.each([['en', 'Everyone in the team'], ['fr', 'Toute l’équipe'], ['zh-CN', '团队所有成员'], ['ru', 'Вся команда']] as const)('reads in %s', async (language, everyone) => {
  const { host } = await mount({ language });
  expect(host.querySelector('.usage-runner option')!.textContent).toBe(everyone);
  expect(host.textContent).not.toMatch(/Läufe|Mitglied|Gerät/);
});

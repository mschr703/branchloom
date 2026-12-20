// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamManagerCoordinationOverview } from '../../src/shared/team-manager-coordination';
import { workAreas, type AreaCommand, type TeamWorkAreas } from '../../src/shared/team-work-areas';
import { TeamManagerCoordination } from '../../src/renderer/components/TeamManagerCoordination';
import { managerSignals } from '../../src/renderer/team-manager-attention';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { areaText } from '../../src/renderer/components/team-work-area-language';

const scope = { projectId: 'project', workspaceId: 'workspace', memberId: 'member' };
function sample() {
  const now = Date.now();
  const board: CollaborativeTeamBoard = { projectName: 'Test', columns: [{ id: 'todo', name: 'To Do' }],
    observedAt: new Date(now).toISOString(), truncated: false, projectPauseState: 'active', queueState: 'off',
    recentMemberRuns: [], cards: ['Logic', 'Shop', 'View'].map(id => ({
      id, title: id, columnId: 'todo', nextStep: null, plannedDueDate: null, priority: 'none', planningArea: null,
      memberRun: null, runningSince: null, revision: 1, completedAt: null, assigneeMemberId: null,
      coordination: { id: 'separate-' + id, openQuestions: 0 },
    })) };
  const areas: TeamWorkAreas = { ...scope, observedAt: now, canRequest: true, canManage: true,
    lists: workAreas.map(area => ({ area, revision: area === 'navigation' ? 2 : 0, muted: false,
      requests: area === 'navigation' ? ['Logic', 'Shop'].map(cardId => ({ id: 'request-' + cardId, mine: false,
        requestedAt: now, expiresAt: now + 86_400_000, startsAt: null, state: 'requested', reason: 'change', cardId, cardRevision: 1 })) : [] })) };
  const report: TeamManagerCoordinationOverview = { workspaceId: scope.workspaceId, projectId: scope.projectId,
    groups: [], proposals: [], canManage: true, canAnalyze: false, truncated: false, workAreas: areas };
  return { board, areas, report, list: areas.lists[2]!, first: areas.lists[2]!.requests[0]! };
}

async function setup(language: LanguagePreference = 'de') {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { board, areas, report, list, first } = sample();
  const get = vi.fn(async () => structuredClone(report));
  const send = vi.fn(async (cmd: AreaCommand) => {
    if (cmd.action === 'coordinate') {
      first.state = 'coordinating';
      first.startsAt = Date.now();
      first.expiresAt = Date.now() + cmd.hours * 3_600_000;
    } else list.requests = list.requests.filter(row => row.id !== ('requestId' in cmd ? cmd.requestId : ''));
    list.revision++;
    return structuredClone(areas);
  });
  const start = vi.fn(), order = vi.fn(), open = vi.fn(), noop = () => undefined;
  vi.stubGlobal('studio', { teamManagerCoordination: get, changeTeamWorkArea: send, startTeamMemberAgent: start,
    changeTeamRunOrder: order, analyzeTeamCoordination: vi.fn() });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
  });
  const render = (canManage = true, offline = false) => act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <TeamManagerCoordination {...scope} board={board} standalone offline={offline} refresh={0} canManage={canManage}
      cardEditing={false} onEditing={noop} onSelect={noop} onSaved={noop} onAccessDenied={noop} onOpenCard={open} />
  </UiLanguageContext.Provider>));
  const panel = () => host.querySelector<HTMLDetailsElement>('.team-work-areas');
  const button = (text: string) => [...panel()!.querySelectorAll('button')].find(item => item.textContent?.trim() === text);
  const click = (text: string) => act(async () => button(text)!.click());
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await render();
  return { board, report, areas, list, first, send, get, open, start, order, panel, render, click, button, advance, host };
}

it('keeps ongoing work and agreements independent and hides conflicts for omitted, muted, changed or closed cards', () => {
  const { board, report, list, first } = sample();
  const read = () => managerSignals(board, report).filter(entry => entry.kind === 'area');
  expect(read()).toMatchObject([{ kind: 'area', cards: [{ id: 'Logic' }, { id: 'Shop' }] }]);
  expect(read()[0]!.next).toContain('Startreihenfolge');
  board.cards[0]!.runningSince = board.observedAt;
  expect(read()[0]!.next).toContain('Andere Arbeiten');
  first.startsAt = Date.now();
  first.state = 'coordinating';
  expect(read()[0]!.target).toBe('Shop');
  expect(read()[0]!.reason).toContain('#Logic');
  list.muted = true;
  expect(read()).toEqual([]);
  list.muted = false;
  board.projectPauseState = 'paused';
  expect(read()).toEqual([]);
  board.projectPauseState = 'active';
  board.cards[1]!.revision++;
  expect(read()).toEqual([]);
  board.cards[1]!.revision--;
  board.cards[0]!.completedAt = board.observedAt;
  expect(read()).toEqual([]);
  board.cards.shift();
  expect(read()).toEqual([]);
});

it.each(LANGUAGE_OPTIONS.map(option => option.value))('coordinates one card after a displayed confirmation in %s', async language => {
  const ui = await setup(language);
  const t = areaText(language);
  expect(ui.panel()!.textContent).toContain(t('notice'));
  expect(ui.panel()!.textContent).toContain(t('navigation'));
  expect(ui.get).toHaveBeenLastCalledWith({ workspaceId: 'workspace', projectId: 'project',
    expectedMemberId: 'member', includeWorkAreas: true });
  await ui.click(t('coordinate'));
  const select = ui.panel()!.querySelector('select')!;
  expect([...select.options].map(option => option.value)).toEqual(['1', '4', '24']);
  await act(async () => { select.value = '4'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(ui.send).not.toHaveBeenCalled();
  expect(ui.panel()!.textContent).toContain('Logic');
  await ui.click(t('confirm'));
  expect(ui.send).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'member',
    action: 'coordinate', confirmed: true, hours: 4, area: 'navigation', expectedRevision: 2,
    cardId: 'Logic', cardRevision: 1, requestId: 'request-Logic' });
  expect(ui.panel()!.textContent).toContain(t('coordinating'));
  expect(ui.button(t('coordinate'))).toBeUndefined();
  await ui.click(t('release'));
  await ui.click(t('confirm'));
  expect(ui.panel()!.textContent).not.toContain('Logic');
  expect(ui.panel()!.textContent).toContain('Shop');
  expect(ui.start).not.toHaveBeenCalled();
  expect(ui.order).not.toHaveBeenCalled();
});

it('stops stale approvals, hides area controls on loss of rights and omits the panel on old coordinators', async () => {
  const ui = await setup();
  await ui.click('Zuständigkeit festlegen');
  ui.list.revision++;
  await ui.advance(15_000);
  expect(ui.button('Bestätigen')?.disabled).toBe(true);
  await ui.click('Abbrechen');
  await ui.render(false);
  expect(ui.button('Zuständigkeit festlegen')).toBeUndefined();
  await ui.render(true, true);
  expect(ui.panel()).toBeNull();
  ui.report.workAreas = undefined;
  await ui.render();
  expect(ui.panel()).toBeNull();
  expect(ui.send).not.toHaveBeenCalled();
});

it('keeps a lapsed assignment visible for release while withholding any new coordination during a pause', async () => {
  const ui = await setup();
  ui.first.state = 'coordinating';
  ui.first.startsAt = Date.now() - 3_600_000 + 16_000;
  ui.first.expiresAt = Date.now() + 16_000;
  await ui.advance(15_000);
  expect(ui.panel()!.textContent).toContain('Zuständig');
  await ui.advance(1_100);
  expect(ui.panel()!.textContent).toContain('Abgelaufen');
  expect(ui.panel()!.textContent).not.toContain('Mehrere Karten');
  ui.board.projectPauseState = 'paused';
  await ui.render();
  await ui.click('Freigeben');
  await ui.click('Bestätigen');
  expect(ui.button('Zuständigkeit festlegen')).toBeUndefined();
  expect(ui.send).toHaveBeenCalledOnce();
});

it('forgets pending picks on a denied refresh and shows a retry-safe failure without disclosing details', async () => {
  const ui = await setup();
  await ui.click('Zuständigkeit festlegen');
  ui.send.mockRejectedValueOnce(Error('secret'));
  await ui.click('Bestätigen');
  expect(ui.button('Bestätigen')?.disabled).toBe(true);
  expect(ui.panel()!.textContent).not.toContain('secret');
  ui.get.mockRejectedValueOnce(Error('HTTP 403'));
  await ui.advance(15_000);
  expect(ui.panel()).toBeNull();
  expect(ui.send).toHaveBeenCalledOnce();
});

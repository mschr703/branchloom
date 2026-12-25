// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamProjectCalendarView } from '../../src/renderer/components/ProjectCalendarView';
import { localDateKey, teamAgendaEvents } from '../../src/renderer/calendar-model';
import type { TeamMemberRunEvent } from '../../src/main/team-workspace';

const scope = { workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'reader' };
const workspace = { member: { workspaceId: scope.workspaceId, id: scope.expectedMemberId }, projects: [{ id: scope.projectId }] };
const now = new Date();
const stamp = (hour: number) => new Date(now.getFullYear(), now.getMonth(), 14, hour).toISOString();
const card = { id: 'card-a', title: 'Update the menu', plannedDueDate: localDateKey(new Date(stamp(9))),
  completedAt: stamp(16), runningSince: null };
const report: TeamMemberRunEvent = { projectId: scope.projectId, sequence: 10, cardId: 'card-b', cardTitle: 'Review the menu',
  runId: 'run', actorId: 'reader', actorName: 'Member', kind: 'running', occurredAt: stamp(10) };

it('shows actual board and run times without inferring completion, start or outcome from intent', () => {
  const kinds: TeamMemberRunEvent['kind'][] = ['reserved', 'dispatching', 'running', 'stop_requested',
    'owner_resolved', 'cancelled', 'expired', 'succeeded', 'failed'];
  const events = teamAgendaEvents(scope.projectId, [card, { id: 'active', title: 'In progress', runningSince: stamp(11) }],
    kinds.map((kind, sequence) => ({ ...report, kind, sequence, runId: 'run-' + sequence })));
  expect(events.filter(item => item.kind === 'completed')).toHaveLength(1);
  expect(events.filter(item => item.kind === 'run-started')).toHaveLength(2);
  expect(events.filter(item => item.kind === 'run-ended').map(item => item.detail))
    .toEqual(['Member · Agent fertig', 'Member · Agent fehlgeschlagen']);
  expect(events.find(item => item.kind === 'planned')).toMatchObject({ date: card.plannedDueDate, time: null });
  expect(events.find(item => item.id === 'active:running')).toMatchObject({ cardId: 'active', time: '11:00' });
  expect(teamAgendaEvents(scope.projectId, [], [{ ...report, occurredAt: 'invalid' }])).toEqual([]);
  expect(() => teamAgendaEvents(scope.projectId, [card], [{ ...report, projectId: 'other' }])).toThrow();
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
function setup() {
  const api = {
    teamWorkspace: vi.fn().mockResolvedValue(workspace),
    teamBoard: vi.fn().mockResolvedValue({ cards: [card], truncated: true }),
    teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [report], hasMore: true }),
    snapshot: vi.fn(), hostedTeamProject: vi.fn(), teamCalendarEvents: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const onOpenCard = vi.fn();
  const render = (overrides = {}) => act(async () => root.render(<TeamProjectCalendarView {...scope}
    onOpenCard={onOpenCard} {...overrides} />));
  return { api, render, onOpenCard };
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.unstubAllGlobals();
});

it('uses the project calendar grid with team-only sources, source links and explicit limits', async () => {
  const { api, render, onOpenCard } = setup();
  await render();
  expect(api.teamBoard).toHaveBeenCalledWith(scope);
  expect(api.teamMemberRunEvents).toHaveBeenCalledWith(scope);
  expect(api.snapshot).not.toHaveBeenCalled();
  expect(api.hostedTeamProject).not.toHaveBeenCalled();
  expect(api.teamCalendarEvents).not.toHaveBeenCalled();
  expect(host.querySelector('.project-calendar-grid')).not.toBeNull();
  expect(host.textContent).toContain('die ersten Karten');
  expect(host.textContent).toContain('letzten 100 Laufmeldungen');
  expect(host.querySelectorAll('.project-calendar-event')).toHaveLength(3);
  const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  await click('.is-run-started button');
  expect(onOpenCard).toHaveBeenLastCalledWith(report.cardId);
  await click('.is-planned button');
  expect(onOpenCard).toHaveBeenLastCalledWith(card.id);
  await click('[aria-label="Nächster Monat"]');
  expect(host.querySelectorAll('.project-calendar-event')).toHaveLength(0);
});

it('removes results immediately on a new scope and refuses revoked or unrelated data', async () => {
  const { api, render } = setup();
  await render();
  expect(host.textContent).toContain(card.title);
  let resolve!: (value: object) => void;
  api.teamWorkspace.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await render({ projectId: 'other' });
  expect(host.textContent).not.toContain(card.title);
  await act(async () => resolve(workspace));
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(api.teamBoard).toHaveBeenCalledTimes(1);
  await render();
  expect(host.textContent).toContain(report.cardTitle);
  api.teamWorkspace.mockResolvedValue({ ...workspace, member: { ...workspace.member, revokedAt: stamp(11) } });
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.textContent).not.toContain(report.cardTitle);
  expect(host.textContent).not.toContain(card.title);
});

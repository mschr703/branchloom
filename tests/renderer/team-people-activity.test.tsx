// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../src/main/team-remote-client';
import type { HostedTeamWorkspace } from '../../src/main/team-local-service';
import { TeamMemberOverview } from '../../src/renderer/components/TeamWorkspaceView';

type Props = ComponentProps<typeof TeamMemberOverview>;
type Card = CollaborativeTeamBoard['cards'][number];
const observedAt = '2026-01-08T11:24:00.000Z';
const before = (ms: number) => new Date(Date.parse(observedAt) - ms).toISOString();
const team = [
  { id: 'a', displayName: 'Ada', role: 'owner', roleRevision: 0, projectAccess: 'edit',
    canEditDraft: true, canManageTask: true, canStartAgent: true, lastCardChangeAt: null },
  { id: 'b', displayName: 'Bea', role: 'developer', roleRevision: 1, projectAccess: 'edit',
    canEditDraft: true, canManageTask: false, canStartAgent: true, lastCardChangeAt: before(4000),
    lastCardChangeCard: { id: 'notes', title: 'Release notes' } },
] satisfies TeamProjectMember[];
const view = { memberId: 'b', displayName: 'Bea', view: 'board' as const, cardId: 'design', observedAt };
const running = { actorId: 'b', actorName: 'Bea', runId: 'first', state: 'running' as const,
  updatedAt: before(6000), stopRequestedAt: null };
function card(id: string, title: string, memberRun: Card['memberRun'] = null): Card {
  return { id, title, memberRun, columnId: 'work', assigneeMemberId: 'a', runningSince: null, plannedDueDate: null,
    completedAt: null, revision: 1, planningArea: null, nextStep: null, priority: 'none' };
}
const cards = [card('design', 'Review design'), card('work', 'Update navigation', running)];
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div'); document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
});
const render = (props: Partial<Props> = {}) => act(async () => root.render(
  <TeamMemberOverview hosted={null} projectMembers={team} presence={[view]} presenceState="live"
    cards={cards} observedAt={observedAt} {...props} />));
const rows = () => [...host.querySelectorAll<HTMLLIElement>('.team-members-list > li')];
const names = () => rows().map((row) => row.querySelector('.team-member-identity strong')?.textContent);

it('distinguishes viewing, a recent verified edit, the last saved change and the actor of an agent run', async () => {
  const onOpenCard = vi.fn();
  await render({ onOpenCard });
  const [owner, member] = rows();
  expect(host.querySelector('.team-online-count')?.textContent).toBe('1 online');
  expect(owner!.querySelector('.team-people-report')).toBeNull();
  expect(member!.textContent).toContain('Online · Board');
  expect(member!.textContent).toContain('Karte geöffnet');
  expect(member!.textContent).not.toContain('Entwurf gerade bearbeitet');
  expect(member!.querySelector('.team-people-change time')?.getAttribute('datetime')).toBe(before(4000));
  expect(member!.querySelector('.team-people-report')?.textContent).toContain('Laufend gemeldet');
  const targets = [...member!.querySelectorAll<HTMLButtonElement>('.team-member-card-link')];
  expect(targets.map((target) => target.textContent)).toEqual(['Review design', 'Release notes', 'Update navigation']);
  await act(async () => { targets.forEach((target) => target.click()); });
  expect(onOpenCard.mock.calls).toEqual([['design'], ['notes'], ['work']]);

  await render({ onOpenCard, presence: [{ ...view, editing: true }] });
  expect(member!.textContent).toContain('Entwurf gerade bearbeitet');
  expect(member!.textContent).not.toContain('Karte geöffnet');
  await render({ onOpenCard, presence: [{ ...view, cardId: undefined, editing: true }] });
  expect(member!.textContent).not.toContain('Entwurf gerade bearbeitet');
  expect(member!.querySelector('.team-people-location button')).toBeNull();
  expect(member!.querySelector('.team-people-change button')?.textContent).toBe('Release notes');
});

it('expires individual locations, transient edit signals and running claims during a stalled refresh', async () => {
  vi.useFakeTimers();
  // The local date is intentionally unrelated to the coordinator clock.
  vi.setSystemTime(new Date('2032-01-01T04:30:00Z'));
  await render({ readStartedAt: Date.now(), presence: [
    { ...view, editing: true }, { ...view, memberId: 'a', displayName: 'Ada', observedAt: before(14_000) },
  ] });
  expect(host.querySelector('.team-online-count')?.textContent).toBe('2 online');
  const advance = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
  await advance(1001);
  expect(host.querySelector('.team-online-count')?.textContent).toBe('1 online');
  expect(rows()[0]!.querySelector('.team-member-avatar')?.getAttribute('data-live')).toBe('false');
  await advance(9000);
  expect(host.textContent).not.toContain('Entwurf gerade bearbeitet');
  expect(host.textContent).toContain('Karte geöffnet');
  await advance(5000);
  expect(host.querySelector('.team-online-count')).toBeNull();
  expect(host.textContent).toContain('Live-Status nicht erreichbar');
  expect(host.textContent).not.toContain('Review design');
  expect(host.textContent).toContain('Release notes');
  await advance(24_000);
  expect(host.textContent).toContain('Zustand ungewiss');
  expect(host.textContent).not.toContain('Laufend gemeldet');
});

it('can show multiple reported runs and differentiates a requested stop from a confirmed outcome', async () => {
  await render({ cards: [
    card('one', 'Build', { ...running, stopRequestedAt: before(200) }),
    card('two', 'Review', { ...running, runId: 'second', state: 'reserved' }),
    card('three', 'Test', { ...running, runId: 'third', state: 'dispatching' }),
  ] });
  expect(host.textContent).toContain('Stopp angefordert');
  expect(host.querySelector('.team-people-more-runs summary')?.textContent).toBe('2 weitere Läufe');
  expect(host.textContent).toContain('Start reserviert');
  expect(host.textContent).toContain('Start wird gemeldet');
  expect(host.textContent).not.toContain('Erfolg gemeldet');
  expect(rows()[0]!.querySelector('.team-people-report')).toBeNull();
});

it('makes no active claim based on stale, future, offline or unowned reports', async () => {
  await render({ cards: [
    card('one', 'Old', { ...running, updatedAt: before(45_001) }),
    card('two', 'Future', { ...running, updatedAt: before(-10), runId: 'future' }),
    { ...card('three', 'Unowned'), runningSince: before(20) },
    card('four', 'Other project', { ...running, actorId: 'unknown', actorName: 'Bea' }),
  ] });
  expect(host.querySelectorAll('.team-people-report[data-uncertain="true"]')).toHaveLength(2);
  expect(host.textContent).not.toMatch(/Laufend gemeldet|Unowned|Other project/);
  await render({ boardUnavailable: true, presenceState: 'unavailable' });
  expect(host.textContent).not.toMatch(/Laufend gemeldet|Online · Board/);
  expect(host.textContent).toContain('Zustand ungewiss');
});

it('keeps bounded completion evidence distinct from the current card and ignores unavailable cards', async () => {
  const finish = { runId: 'complete', cardId: 'work', actorId: 'b', actorName: 'Bea', state: 'failed' as const,
    exitCode: 1, updatedAt: before(2000) };
  await render({ cards: [card('work', 'Update navigation')], recentMemberRuns: [
    finish, { ...finish, runId: 'older', state: 'succeeded', updatedAt: before(30_000) },
    { ...finish, runId: 'unknown', actorId: 'a', cardId: 'hidden' },
  ] });
  expect(host.querySelectorAll('.team-people-report')).toHaveLength(1);
  expect(rows()[1]!.textContent).toContain('Fehler gemeldet');
  expect(host.textContent).not.toContain('Erfolg gemeldet');
  expect(host.querySelector('.team-people-report time')?.getAttribute('datetime')).toBe(finish.updatedAt);
  await render({ recentMemberRuns: [finish] });
  expect(host.textContent).toContain('Laufend gemeldet');
  expect(host.textContent).not.toContain('Fehler gemeldet');
});

it('keeps people without project access out of the online count and hides their project evidence', async () => {
  const hosted: HostedTeamWorkspace = {
    workspaceId: 'team', name: 'Team', projectId: 'project', coordinatorUrl: 'http://127.0.0.1:1234',
    defaultMemberAccess: 'edit', members: team.map((member) => ({
      ...member, workspaceId: 'team', extraCapabilities: [], revokedAt: null,
    })),
  };
  await render({ hosted, projectMembers: [team[0]!], workspaceId: 'team', projectId: 'project', currentMemberId: 'a',
    onRoleChanged: vi.fn(), presence: [{ ...view, editing: true }] });
  expect(host.querySelector('.team-online-count')?.textContent).toBe('0 online');
  const row = rows()[1]!;
  expect(row.textContent).toContain('Kein Projektzugang');
  expect(row.textContent).not.toMatch(/Release notes|Update navigation|Review design|Online · Board/);
  expect(row.querySelector('.team-member-color-control')).toBeNull();
  await act(async () => { row.querySelector<HTMLElement>('.team-member-menu > summary')!.click(); });
  const toggle = row.querySelector<HTMLElement>('.team-member-role-control summary')!;
  expect(toggle.getAttribute('aria-label')).toContain('Bea');
  await act(async () => toggle.click());
  const select = row.querySelector('select')!;
  select.focus();
  await act(async () => { select.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })); });
  // The first Escape closes the inner choice, the second one the menu of the row.
  const menu = row.querySelector<HTMLDetailsElement>('.team-member-menu')!;
  expect(row.querySelector<HTMLDetailsElement>('.team-member-role-control')?.open).toBe(false);
  expect(document.activeElement).toBe(toggle);
  expect(menu.open).toBe(true);
  await act(async () => { toggle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })); });
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(menu.querySelector('summary'));
});

it('sorts by actual presence on demand, keeps search scoped to the roster and never mutates its input', async () => {
  const members = [...team, ...['Clara', 'Dara', 'Elena', 'Finn'].map((displayName) => ({
    ...team[1]!, id: displayName, displayName,
  }))];
  await render({ projectMembers: members });
  const select = host.querySelector('select[aria-label="Mitglieder sortieren"]') as HTMLSelectElement;
  await act(async () => { select.value = 'online'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(names().slice(0, 2)).toEqual(['Bea', 'Ada']);
  expect(members[0]!.displayName).toBe('Ada');
  const search = host.querySelector<HTMLInputElement>('input[type=search]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, ' CLAR ');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(names()).toEqual(['Clara']);
  expect(host.querySelector('.team-online-count')?.textContent).toBe('1 online');
});

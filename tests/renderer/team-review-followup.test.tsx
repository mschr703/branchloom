// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamCalendarEvent } from '../../src/shared/team-calendar';
import { NotificationCenter } from '../../src/renderer/components/NotificationCenter';
import { ManagerMoments } from '../../src/renderer/components/ManagerMoments';
import { ReviewFollowupProvider } from '../../src/renderer/components/ReviewFollowups';
import { loadTeamReminderState, DEFAULT_TEAM_REMINDER_PREFERENCES, saveTeamReminderPreferences } from '../../src/renderer/team-calendar-reminders';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const memberId = '33333333-3333-4333-8333-333333333333';
const cardId = '44444444-4444-4444-8444-444444444444';
const scope = { projectId, workspaceId, memberId };

function setup() {
  const host = document.createElement('main');
  document.body.append(host);
  const root = createRoot(host);
  const now = Date.now();
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  const event: TeamCalendarEvent = { projectId, kind: 'review', cardId, agenda: 'Keep this agenda in the calendar',
    id: '55555555-5555-4555-8555-555555555555', participantIds: [memberId], title: 'Interface review',
    startsAt: at(-40), endsAt: at(-10), timeZone: 'Europe/Berlin', revision: 1, cancelledAt: null,
    createdAt: at(-100), updatedAt: at(-90), createdBy: memberId };
  const board: CollaborativeTeamBoard = { projectName: 'Sample', observedAt: at(0), queueState: 'off',
    projectPauseState: 'active', truncated: false, columns: [{ id: 'work', name: 'Work' }], recentMemberRuns: [],
    cards: [{ id: cardId, title: 'Home page', columnId: 'work', priority: 'none', revision: 7,
      assigneeMemberId: memberId, runningSince: null, memberRun: null, planningArea: null,
      nextStep: null, completedAt: null, plannedDueDate: null }] };
  const report = { workspaceId, projectId, canManage: true, canAnalyze: false, truncated: false, groups: [], proposals: [] };
  const api = {
    teamConnections: vi.fn().mockResolvedValue([]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId }, projects: [{ id: projectId }] }),
    teamCalendarEvents: vi.fn(async () => ({ projectId, observedAt: at(0), truncated: false, events: [{ ...event }] })),
    teamBoard: vi.fn(async () => board),
    teamManagerSettings: vi.fn(async () => ({ workspaceId, repliesSupported: false, initiative: 'attentive' })),
    listTeamTopicMutes: vi.fn(async (): Promise<string[]> => []),
    teamProjectMembers: vi.fn(async () => [{ id: memberId, role: 'owner', projectAccess: 'edit', canManageTask: true, canStartAgent: true }]),
    globalInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false, limitReached: false }),
    releaseUpdateState: vi.fn().mockResolvedValue({ phase: 'current', currentVersion: '0.1.20',
      availableVersion: null, percent: null, message: null }),
    onReleaseUpdateState: vi.fn().mockReturnValue(() => undefined),
    previewDeviceManager: vi.fn(), startDeviceManager: vi.fn(), postTeamProjectMessage: vi.fn(),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  saveTeamReminderPreferences(window.localStorage, { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' });
  loadTeamReminderState(window.localStorage, scope, new Date(at(-100)));
  onTestFinished(async () => {
    await act(async () => root.unmount());
    window.localStorage.clear(); window.sessionStorage.clear(); vi.unstubAllGlobals(); host.remove();
  });
  const calendar = vi.fn(), discussion = vi.fn(), ask = vi.fn();
  const settings = { ...scope, agentId: 'local', revision: 1, profiles: [], attempts: 0, limit: 1 };
  const render = () => act(async () => { root.render(<ReviewFollowupProvider>
    <NotificationCenter activeProjectId={projectId} reminderAccount={scope} onOpenItem={vi.fn()} onOpenInbox={vi.fn()}
      onOpenTeamCalendar={calendar} onOpenTeamDiscussion={discussion} />
    <ManagerMoments board={board} scope={scope} settings={settings} report={report} onAsk={ask} />
  </ReviewFollowupProvider>); });
  const click = (selector: string) => act(async () => {
    const button = host.querySelector<HTMLButtonElement>(selector);
    if (!button) throw Error('Missing button ' + selector);
    button.click();
  });
  const moment = () => host.querySelector('.manager-moments');
  return { host, api, at, event, board, render, click, calendar, discussion, ask, moment };
}

it('shares a single reminder with the manager, opens only the card topic and dismisses on both surfaces with zero model calls', async () => {
  const f = setup();
  await f.render();
  expect(f.api.teamCalendarEvents).toHaveBeenCalledOnce();
  expect(f.moment()?.textContent).toContain('Interface review');
  expect(f.moment()?.textContent).toContain('Home page');
  expect(f.moment()?.textContent).not.toContain('Frage prüfen');
  expect(f.host.querySelector('.notification-count')?.textContent).toBe('1');
  await f.click('.notification-trigger');
  expect(f.host.querySelector('.notification-reminder')?.textContent).toContain('Ergebnis festhalten');
  expect(f.host.textContent).not.toContain(f.event.agenda);
  await f.click('.manager-moments .device-manager-actions button:first-child');
  expect(f.calendar).toHaveBeenCalledWith({ workspaceId, projectId, eventId: f.event.id, startsAt: f.event.startsAt });
  await f.click('.manager-moments .device-manager-actions button:nth-child(2)');
  expect(f.discussion).toHaveBeenCalledWith({ workspaceId, projectId, topicCardId: cardId });
  await f.click('.manager-moments .icon-button');
  expect(f.moment()).toBeNull();
  expect(f.host.querySelector('.notification-count')).toBeNull();
  await f.click('.notification-trigger');
  expect(f.host.querySelector('.notification-reminder')).toBeNull();
  expect(JSON.stringify(window.localStorage)).not.toContain(f.event.title);
  expect(f.api.teamBoard).toHaveBeenLastCalledWith({ workspaceId, projectId, expectedMemberId: memberId });
  for (const call of [f.ask, f.api.startDeviceManager, f.api.previewDeviceManager, f.api.postTeamProjectMessage])
    expect(call).not.toHaveBeenCalled();
});

it('withdraws all old event titles for the affected member if the account loses access during a click', async () => {
  const f = setup();
  f.api.teamCalendarEvents.mockResolvedValue({ projectId, observedAt: f.at(0), truncated: false, events: [
    { ...f.event }, { ...f.event, title: 'Private second title', id: '66666666-6666-4666-8666-666666666666' },
  ] });
  await f.render();
  await f.click('.notification-trigger');
  expect(f.host.querySelectorAll('.notification-reminder')).toHaveLength(2);
  f.api.teamBoard.mockRejectedValueOnce(Error('Team access was revoked'));
  await f.click('.notification-reminder-actions button:first-child');
  expect(f.host.textContent).not.toContain('Private second title');
  expect(f.host.textContent).not.toContain(f.event.title);
  expect(f.moment()).toBeNull();
  expect(f.discussion).not.toHaveBeenCalled();
});

it('keeps only the ordinary reminder if an older server lacks topic mutes', async () => {
  const f = setup();
  f.api.listTeamTopicMutes.mockRejectedValue(Error('Coordinator request failed (HTTP 404).'));
  await f.render();
  await f.click('.notification-trigger');
  expect(f.host.querySelector('.notification-reminder')?.textContent).toContain(f.event.title);
  expect(f.host.textContent).not.toContain('Home page');
  expect(f.host.textContent).not.toContain('Zum Kartengespräch');
  expect(f.moment()).toBeNull();
});

it('does not request card context before a review ends or once a reminder is snoozed', async () => {
  const f = setup();
  f.event.endsAt = f.at(15);
  await f.render();
  expect(f.api.teamBoard).not.toHaveBeenCalled();
  expect(f.moment()).toBeNull();
  f.event.endsAt = f.at(-5);
  await f.click('.notification-trigger');
  expect(f.moment()).not.toBeNull();
  await f.click('.notification-reminder-actions button:nth-child(2)');
  expect(f.moment()).toBeNull();
  expect(f.host.querySelector('.notification-count')).toBeNull();
});

it.each(['changed-time','changed-card','renamed','cancelled','not-invited','muted','revoked','paused','completed',
  'lost-role','member-switch','clock-skew'] as const)(
  'drops a stale follow-up before navigation on %s', async reason => {
    const f = setup();
    await f.render();
    expect(f.moment()).not.toBeNull();
    if (reason === 'changed-time') f.event.revision++;
    if (reason === 'renamed') f.event.title = 'New purpose';
    if (reason === 'lost-role') f.api.teamProjectMembers.mockResolvedValueOnce([]);
    if (reason === 'member-switch') f.api.teamWorkspace.mockResolvedValueOnce({ member: { id: 'other' }, projects: [{ id: projectId }] });
    if (reason === 'clock-skew') f.api.teamBoard.mockResolvedValueOnce({ ...f.board, observedAt: f.at(-1) });
    if (reason === 'changed-card') f.api.teamBoard.mockResolvedValueOnce({ ...f.board, cards: [{ ...f.board.cards[0]!, revision: 8 }] });
    if (reason === 'cancelled') f.event.cancelledAt = f.at(0);
    if (reason === 'not-invited') f.event.participantIds = [];
    if (reason === 'muted') f.api.listTeamTopicMutes.mockResolvedValue([cardId]);
    if (reason === 'revoked') f.api.teamCalendarEvents.mockRejectedValueOnce(Error('Team access was revoked'));
    if (reason === 'paused') f.api.teamBoard.mockResolvedValueOnce({ ...f.board, projectPauseState: 'paused' });
    if (reason === 'completed') f.api.teamBoard.mockResolvedValueOnce({ ...f.board, cards: [{ ...f.board.cards[0]!, completedAt: f.at(-4) }] });
    await f.click('.manager-moments .device-manager-actions button:nth-child(2)');
    expect(f.discussion).not.toHaveBeenCalled();
    expect(f.calendar).not.toHaveBeenCalled();
    expect(f.moment()).toBeNull();
  });

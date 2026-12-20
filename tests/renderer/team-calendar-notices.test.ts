// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadTeamCalendarNotices } from '../../src/renderer/team-calendar-notices';
import { DEFAULT_TEAM_REMINDER_PREFERENCES } from '../../src/renderer/team-calendar-reminders';
import type { TeamCalendarEvent } from '../../src/shared/team-calendar';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const memberId = '33333333-3333-4333-8333-333333333333';
const event: TeamCalendarEvent = {
  id: '44444444-4444-4444-8444-444444444444', projectId, kind: 'review', title: 'Synthetic review',
  startsAt: '2026-12-05T12:10:00.000Z', endsAt: '2026-12-05T12:40:00.000Z', timeZone: 'UTC',
  agenda: 'Review sample', participantIds: [memberId], cardId: null, revision: 1,
  cancelledAt: null, createdBy: memberId, createdAt: '2026-12-04T12:00:00.000Z',
  updatedAt: '2026-12-04T12:00:00.000Z',
};
const now = new Date('2026-12-05T12:00:00.000Z');
const noQuiet = { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' };

function installStudio(events: TeamCalendarEvent[] = [event]) {
  const api = {
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId, memberId }]),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: memberId },
      projects: [{ id: projectId, name: 'Synthetic project' }] }),
    teamCalendarEvents: vi.fn().mockResolvedValue({ projectId, observedAt: now.toISOString(),
      events, truncated: false }),
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: api });
  return api;
}

afterEach(() => { Reflect.deleteProperty(window, 'studio'); window.localStorage.clear(); });

describe('authorized team calendar notices', () => {
  it('derives a due reminder from a fresh coordinator read without persisting event text', async () => {
    const api = installStudio();
    const page = await loadTeamCalendarNotices(projectId, noQuiet,
      window.localStorage, now);
    expect(api.teamCalendarEvents).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: memberId });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.event.title).toBe('Synthetic review');
    expect(Array.from({ length: window.localStorage.length }, (_, index) =>
      window.localStorage.getItem(window.localStorage.key(index)!)).join(' ')).not.toContain('Synthetic review');
    expect(page.limited).toBe(false);
  });

  it('removes visible event text when the authorized read fails or project access disappears', async () => {
    const api = installStudio();
    expect((await loadTeamCalendarNotices(projectId, noQuiet,
      window.localStorage, now)).items).toHaveLength(1);
    api.teamCalendarEvents.mockRejectedValueOnce(new Error('Coordinator is unavailable'));
    const offline = await loadTeamCalendarNotices(projectId, noQuiet,
      window.localStorage, now);
    expect(offline).toEqual({ items: [], limited: true });
    api.teamWorkspace.mockResolvedValueOnce({ member: { id: memberId }, projects: [] });
    const revoked = await loadTeamCalendarNotices(projectId, noQuiet,
      window.localStorage, now);
    expect(revoked).toEqual({ items: [], limited: false });
    expect(window.localStorage.length).toBe(0);
  });

  it('reads only the selected account even if another connection reports the same project ID', async () => {
    const api = installStudio();
    const account = { workspaceId, memberId };
    api.teamConnections.mockResolvedValue([{ workspaceId: '66666666-6666-4666-8666-666666666666', memberId }]);
    const read = () => loadTeamCalendarNotices(projectId, noQuiet, window.localStorage, now, account);
    expect((await read()).items.map(item => item.scope)).toEqual([{ ...account, projectId }]);
    expect(api.teamConnections).not.toHaveBeenCalled();
    api.teamWorkspace.mockResolvedValueOnce({ member: { id: memberId }, projects: [{ id: projectId, archived: true }] });
    expect((await read()).items).toEqual([]);
    api.teamWorkspace.mockResolvedValueOnce({ member: { id: event.id }, projects: [{ id: projectId }] });
    expect((await read()).items).toEqual([]);
    expect(api.teamCalendarEvents).toHaveBeenCalledOnce();
  });

  it('does not notify other members or revive cancelled event text', async () => {
    installStudio([{ ...event, participantIds: ['55555555-5555-4555-8555-555555555555'] },
      { ...event, id: '66666666-6666-4666-8666-666666666666', cancelledAt: now.toISOString() }]);
    const page = await loadTeamCalendarNotices(projectId, DEFAULT_TEAM_REMINDER_PREFERENCES,
      window.localStorage, now);
    expect(page.items).toEqual([]);
  });

  it('keeps an authorized overdue event out of the bell during current quiet hours', async () => {
    const start = new Date(2026, 11, 5, 22, 5);
    const confirmed = { ...event, startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 30 * 60_000).toISOString() };
    const api = installStudio([confirmed]);
    // The first authorized read establishes a baseline before this meeting.
    await loadTeamCalendarNotices(projectId, DEFAULT_TEAM_REMINDER_PREFERENCES,
      window.localStorage, new Date(2026, 11, 5, 20, 0));
    const returnedDuringQuiet = await loadTeamCalendarNotices(projectId,
      DEFAULT_TEAM_REMINDER_PREFERENCES, window.localStorage, new Date(2026, 11, 5, 23, 0));
    expect(api.teamCalendarEvents).toHaveBeenCalledTimes(2);
    expect(returnedDuringQuiet).toEqual({ items: [], limited: false });
    const nextMorning = await loadTeamCalendarNotices(projectId,
      DEFAULT_TEAM_REMINDER_PREFERENCES, window.localStorage, new Date(2026, 11, 6, 8, 0));
    expect(nextMorning.items.map((item) => item.event.id)).toEqual([confirmed.id]);
  });
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadTeamCalendarNotices } from '../../src/renderer/team-calendar-notices';
import { DEFAULT_TEAM_REMINDER_PREFERENCES, hearTeamEvent, loadTeamReminderState, readTeamEvent, snoozeTeamReminder } from '../../src/renderer/team-calendar-reminders';
import type { SeenReminders } from '../../src/shared/background-reminders';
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
  it.each([15, 0] as const)('catches a %i-minute reminder that becomes due while reopening the calendar', async leadMinutes => {
    const api = installStudio();
    const due = Date.parse(event.startsAt) - leadMinutes * 60_000;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(due - 1_000);
      api.teamCalendarEvents.mockImplementationOnce(async () => {
        vi.setSystemTime(due);
        return { projectId, events: [event], observedAt: new Date().toISOString(), truncated: false };
      });
      const page = await loadTeamCalendarNotices(projectId, { ...noQuiet, leadMinutes },
        window.localStorage, undefined, { workspaceId, memberId });
      expect(page.items).toMatchObject([{ dueAt: new Date(due).toISOString(), late: false }]);
      expect(api.teamCalendarEvents).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it('respects quiet hours starting during the calendar request', async () => {
    const start = new Date(2026, 11, 5, 22, 5);
    const appointment = { ...event, startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 30 * 60_000).toISOString() };
    const api = installStudio();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 11, 5, 21, 59, 59));
      api.teamCalendarEvents.mockImplementationOnce(async () => {
        vi.setSystemTime(new Date(2026, 11, 5, 22, 0));
        return { projectId, events: [appointment], observedAt: new Date().toISOString(), truncated: false };
      });
      expect(await loadTeamCalendarNotices(projectId, DEFAULT_TEAM_REMINDER_PREFERENCES, window.localStorage))
        .toEqual({ items: [], limited: false });
    } finally { vi.useRealTimers(); }
  });

  it('marks a partial calendar as limited even when no reminder is visible', async () => {
    const api = installStudio();
    api.teamCalendarEvents.mockResolvedValueOnce({ projectId, events: [], observedAt: now.toISOString(), truncated: true });
    expect(await loadTeamCalendarNotices(projectId, noQuiet, window.localStorage, now))
      .toEqual({ items: [], limited: true });
  });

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

describe('what the person already saw in Windows', () => {
  const key = `${event.id}@${event.startsAt}`, scope = { workspaceId, projectId, memberId };
  const minutes = (count: number) => new Date(now.getTime() + count * 60_000), early = minutes(-180);
  const moved = { ...event, startsAt: '2026-12-05T15:00:00.000Z', endsAt: '2026-12-05T15:30:00.000Z', revision: 2 };
  const read = async (at: Date, seen: Partial<SeenReminders> = {}, member = memberId) => (await loadTeamCalendarNotices(projectId, noQuiet,
    window.localStorage, at, undefined, { [member]: { reminders: [], changes: [], ...seen } })).items;
  /** The person knows the event at 12:10. */
  async function known() {
    const api = installStudio();
    expect(await read(early)).toEqual([]);
    return (...events: TeamCalendarEvent[]) => { api.teamCalendarEvents.mockResolvedValue({ projectId, events, observedAt: now.toISOString(), truncated: false }); };
  }

  it('keeps a reminder within reach until the event ends, and makes it news again only when postponed', async () => {
    const seen = { reminders: [key] };
    installStudio();
    expect(await read(now, seen)).toMatchObject([{ key, seen: true }]);
    expect((await read(now))[0]!.seen).toBeUndefined();
    expect(await read(new Date(event.endsAt), seen)).toEqual([]);
    expect(await read(new Date(event.endsAt))).toMatchObject([{ key, late: true }]);
    snoozeTeamReminder(window.localStorage, scope, loadTeamReminderState(window.localStorage, scope), key, minutes(10));
    expect(await read(minutes(5), seen)).toEqual([]);
    expect((await read(minutes(10), seen))[0]!.seen).toBeUndefined();
    seen.reminders.push(`${key}#${minutes(10).toISOString()}`);
    expect(await read(minutes(10), seen)).toMatchObject([{ key, seen: true }]);
  });

  it('lists what is new above it', async () => {
    const other = { ...event, id: '66666666-6666-4666-8666-666666666666', startsAt: minutes(12).toISOString() };
    installStudio([event, other]);
    expect((await read(now, { reminders: [key] })).map((notice) => [notice.event.id, notice.seen])).toEqual([[other.id, undefined], [event.id, true]]);
  });

  it('keeps a change to read until it is settled, and counts only the next one', async () => {
    const answer = await known(), seen = { changes: [moved] };
    answer(moved);
    expect(await read(early, seen)).toMatchObject([{ seen: true, change: { was: event.startsAt } }]);
    // Another title is no other time.
    answer({ ...moved, revision: 3, title: 'Synthetic retitled' });
    expect(await read(early, seen)).toMatchObject([{ seen: true, change: { was: event.startsAt } }]);
    const cancelled = { ...moved, revision: 4, cancelledAt: early.toISOString() };
    answer(cancelled);
    const [news] = await read(early, seen);
    expect(news).toMatchObject({ event: cancelled, change: { was: moved.startsAt } });
    expect(news!.seen).toBeUndefined();
    hearTeamEvent(window.localStorage, scope, cancelled);
    expect(await read(early, seen)).toEqual([]);
  });

  it.each(['Windows', 'the open bell'] as const)('tells that an event is back at its old time after the person saw the move in %s', async (place) => {
    const answer = await known(), seen = place === 'Windows' ? { changes: [moved] } : {};
    answer(moved);
    await read(early, seen);
    if (place === 'the open bell') readTeamEvent(window.localStorage, scope, moved);
    expect(await read(early, seen)).toMatchObject([{ seen: true }]);
    answer({ ...event, revision: 3 });
    const [back, ...more] = await read(early, seen);
    expect(more).toEqual([]);
    expect(back).toMatchObject({ event: { startsAt: event.startsAt }, change: { was: moved.startsAt } });
    expect(back!.seen).toBeUndefined();
  });

  it('does not hide a move behind the reminder for the new time', async () => {
    const answer = await known(), soon = { ...event, startsAt: '2026-12-05T09:10:00.000Z', endsAt: '2026-12-05T09:40:00.000Z', revision: 2 };
    const reminders = [`${event.id}@${soon.startsAt}`];
    answer(soon);
    const [news] = await read(early, { reminders });
    expect(news).toMatchObject({ key: reminders[0], change: { was: event.startsAt } });
    expect(news!.seen).toBeUndefined();
    const [both] = await read(early, { reminders, changes: [soon] });
    expect(both).toMatchObject({ key: reminders[0], seen: true });
    expect(both!.change).toBeUndefined();
  });

  it('is no knowledge of another member of this device', async () => {
    const answer = await known(), other = '55555555-5555-4555-8555-555555555555';
    answer(moved);
    const [news] = await read(early, { changes: [moved] }, other);
    expect(news).toMatchObject({ change: { was: event.startsAt } });
    expect(news!.seen).toBeUndefined();
  });

  it('still leads to the decision after a review with a card', async () => {
    const cardId = '77777777-7777-4777-8777-777777777777', ended = new Date(event.endsAt), observedAt = ended.toISOString();
    const api = installStudio([{ ...event, cardId }]);
    await read(now);
    api.teamCalendarEvents.mockResolvedValue({ projectId, events: [{ ...event, cardId }], observedAt, truncated: false });
    Object.assign(api, { listTeamTopicMutes: vi.fn().mockResolvedValue([]), teamBoard: vi.fn().mockResolvedValue({ projectPauseState: 'active', observedAt,
      columns: [{ id: 'doing', name: 'Doing' }], cards: [{ id: cardId, columnId: 'doing', completedAt: null, revision: 1, title: 'Synthetic card' }] }) });
    const [notice] = await read(ended, { reminders: [key] });
    expect(notice).toMatchObject({ key, review: { cardTitle: 'Synthetic card' } });
    expect(notice!.seen).toBeUndefined();
  });
});

describe('moved and cancelled events in the bell', () => {
  const early = new Date('2026-12-05T09:00:00.000Z');
  const moved = { ...event, startsAt: '2026-12-05T15:00:00.000Z', endsAt: '2026-12-05T15:30:00.000Z', revision: 2 };
  const scope = { workspaceId, projectId, memberId };
  function bell() {
    const api = installStudio();
    return { answer: (...events: TeamCalendarEvent[]) => api.teamCalendarEvents.mockResolvedValue({ projectId, events, observedAt: now.toISOString(), truncated: false }),
      read: async (at = early, preferences = noQuiet) => (await loadTeamCalendarNotices(projectId, preferences, window.localStorage, at)).items };
  }

  it('keeps a move until the person settles it and tells about the cancellation after that', async () => {
    const { answer, read } = bell();
    expect(await read()).toEqual([]);
    answer(moved);
    await read();
    const [notice, ...more] = await read();
    expect(more).toEqual([]);
    expect(notice).toMatchObject({ key: `${event.id}#2`, event: { startsAt: moved.startsAt }, change: { was: event.startsAt } });
    hearTeamEvent(window.localStorage, notice!.scope, notice!.event);
    expect(await read()).toEqual([]);
    const cancelledAt = '2026-12-05T08:30:00.000Z';
    answer({ ...moved, revision: 3, cancelledAt });
    expect(await read()).toMatchObject([{ event: { cancelledAt }, change: { was: moved.startsAt } }]);
    expect(JSON.stringify(window.localStorage)).not.toContain('Synthetic');
    // Nobody needs to hear that something is cancelled which would be over by now.
    expect(await read(new Date(moved.endsAt))).toEqual([]);
  });

  it('names an earlier time that has passed as long as the person would still come at the old one', async () => {
    const { answer, read } = bell();
    await read();
    answer({ ...event, startsAt: '2026-12-05T08:00:00.000Z', endsAt: '2026-12-05T08:30:00.000Z', revision: 2 });
    expect(await read()).toMatchObject([{ key: `${event.id}#2`, late: false, change: { was: event.startsAt } }]);
    expect(await read(new Date(event.endsAt))).toEqual([]);
  });

  it('shows one entry when the reminder for the new time is already due', async () => {
    const { answer, read } = bell();
    await read();
    const soon = { ...event, startsAt: '2026-12-05T09:10:00.000Z', endsAt: '2026-12-05T09:40:00.000Z', revision: 2 };
    answer(soon);
    expect(await read()).toMatchObject([{ key: `${event.id}@${soon.startsAt}`, change: { was: event.startsAt } }]);
    hearTeamEvent(window.localStorage, scope, soon);
    const [reminder] = await read();
    expect(reminder?.change).toBeUndefined();
    expect(reminder?.key).toBe(`${event.id}@${soon.startsAt}`);
  });

  it('puts a due reminder and what somebody can be wrong about first at the top', async () => {
    const { answer, read } = bell();
    const at = (digit: string, start: string, patch: Partial<TeamCalendarEvent> = {}) => ({ ...event,
      id: [8, 4, 4, 4, 12].map((length, part) => (['', '', '4', '8', ''][part] + digit.repeat(12)).slice(0, length)).join('-'),
      startsAt: '2026-12-05T' + start + ':00.000Z', endsAt: '2026-12-05T' + start.slice(0, 2) + ':59:00.000Z', ...patch });
    const soon = at('7', '09:10');
    answer(at('6', '15:00'), at('8', '12:00'), at('9', '14:00'), soon);
    await read();
    answer(at('6', '13:00', { revision: 2 }), at('8', '16:00', { revision: 2 }), at('9', '10:00', { revision: 2 }), soon);
    expect((await read()).map((notice) => [notice.event.id[0], notice.change?.was.slice(11, 16)]))
      .toEqual([['7', undefined], ['9', '14:00'], ['8', '12:00'], ['6', '15:00']]);
  });

  it('says nothing about a new invitation, a new title or a change of the person', async () => {
    const { answer, read } = bell();
    await read();
    answer({ ...event, title: 'Synthetic retitled', revision: 2 }, { ...moved, id: '66666666-6666-4666-8666-666666666666' });
    expect(await read()).toEqual([]);
    // Saved in the calendar of this window.
    hearTeamEvent(window.localStorage, scope, { ...moved, revision: 3 });
    answer({ ...moved, revision: 3 });
    expect(await read()).toEqual([]);
  });

  it('does not take a slow old answer for a move', async () => {
    const { answer, read } = bell(), slow = Promise.withResolvers<unknown>();
    await read();
    vi.mocked(window.studio.teamCalendarEvents).mockReturnValueOnce(slow.promise as never);
    const late = read();
    // Moved away and back while the first answer is still on its way.
    answer({ ...event, revision: 3 });
    expect(await read()).toEqual([]);
    slow.resolve({ projectId, events: [moved], observedAt: now.toISOString(), truncated: false });
    await late;
    expect(await read()).toEqual([]);
  });

  it('waits for the end of quiet hours', async () => {
    const { answer, read } = bell();
    const evening = new Date(2026, 11, 4, 23, 0), morning = new Date(2026, 11, 5, 8, 0);
    const preferences = { ...DEFAULT_TEAM_REMINDER_PREFERENCES, leadMinutes: 0 as const };
    await read(new Date(2026, 11, 4, 20, 0), preferences);
    answer({ ...event, revision: 2, cancelledAt: '2026-12-04T21:00:00.000Z' });
    expect(await read(evening, preferences)).toEqual([]);
    expect(await read(morning, preferences)).toHaveLength(1);
  });

  it('starts anew without a word after access was lost', async () => {
    const { answer, read } = bell();
    await read();
    vi.mocked(window.studio.teamWorkspace).mockResolvedValueOnce({ member: { id: memberId }, projects: [] } as never);
    answer(moved);
    expect(await read()).toEqual([]);
    expect(await read()).toEqual([]);
  });
});

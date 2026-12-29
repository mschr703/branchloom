// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { TeamCalendarEvent } from '../../src/shared/team-calendar';
import { managerReminderIds } from '../../src/renderer/team-manager-calendar';
import { DEFAULT_TEAM_REMINDER_PREFERENCES, allTeamReminderMarks, clearTeamReminderState, dismissTeamReminder,
  dueTeamReminders, loadTeamReminderState, readTeamEvent, readTeamReminderPreferences, saveTeamReminderPreferences,
  settleTeamEvent, snoozeTeamReminder, type TeamReminderScope } from '../../src/renderer/team-calendar-reminders';

const scope: TeamReminderScope = { workspaceId: '11111111-1111-4111-8111-111111111111',
  projectId: '22222222-2222-4222-8222-222222222222', memberId: '33333333-3333-4333-8333-333333333333' };
const otherMember = '44444444-4444-4444-8444-444444444444';
const at = (value: string) => new Date(value);
const noQuiet = { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietStart: '00:00', quietEnd: '00:00' };
const meeting = (patch: Partial<TeamCalendarEvent> = {}): TeamCalendarEvent => ({
  id: '55555555-5555-4555-8555-555555555555', projectId: scope.projectId,
  kind: 'meeting', title: 'Synthetic meeting', startsAt: '2026-12-05T10:00:00.000Z',
  endsAt: '2026-12-05T11:00:00.000Z', timeZone: 'Europe/Berlin', agenda: 'Synthetic agenda',
  participantIds: [scope.memberId], cardId: null, revision: 1, cancelledAt: null,
  createdBy: otherMember, createdAt: '2026-12-04T10:00:00.000Z',
  updatedAt: '2026-12-04T10:00:00.000Z', ...patch,
});

afterEach(() => window.localStorage.clear());

it('uses the single shared event lead with personal opt-out, quiet hours and dismissal', () => {
  const state = loadTeamReminderState(window.localStorage, scope, at('2026-12-05T07:00:00.000Z'));
  const now = at('2026-12-05T09:05:00.000Z');
  const event = meeting({ managerLeadMinutes: 60 });
  expect(dueTeamReminders([meeting()], scope, noQuiet, state, now)).toEqual([]);
  const due = dueTeamReminders([event], scope, noQuiet, state, now);
  expect(due).toMatchObject([{ dueAt: '2026-12-05T09:00:00.000Z' }]);
  saveTeamReminderPreferences(window.localStorage, noQuiet);
  expect(managerReminderIds([event], scope, now)).toEqual([event.id]);
  dismissTeamReminder(window.localStorage, scope, state, due[0]!.key);
  expect(managerReminderIds([{ ...event, managerLeadMinutes: 30 }], scope, at('2026-12-05T09:45:00.000Z'))).toEqual([]);
  expect(dueTeamReminders([event], scope, { ...noQuiet, enabled: false }, state, now)).toEqual([]);
  const earlier = new Date(now.getTime() - 3_600_000), later = new Date(now.getTime() + 3_600_000);
  const localClock = (date: Date) => String(date.getHours()).padStart(2, '0') + ':00';
  expect(dueTeamReminders([event], scope, { ...noQuiet, quietStart: localClock(earlier), quietEnd: localClock(later) }, state, now)).toEqual([]);
  expect(dueTeamReminders([event], scope, noQuiet, { ...state, dismissed: [due[0]!.key] }, now)).toEqual([]);
  expect(dueTeamReminders([meeting({ managerLeadMinutes: 0 })], scope, noQuiet, state, at('2026-12-05T09:59:00.000Z'))).toEqual([]);
});

describe('team calendar reminder state', () => {
  it('validates local settings and keeps one activation baseline per workspace, project and member', () => {
    expect(readTeamReminderPreferences(window.localStorage)).toEqual(DEFAULT_TEAM_REMINDER_PREFERENCES);
    const saved = saveTeamReminderPreferences(window.localStorage, {
      enabled: false, leadMinutes: 30, quietStart: '23:30', quietEnd: '07:15',
    });
    expect(readTeamReminderPreferences(window.localStorage)).toEqual(saved);
    window.localStorage.setItem('branchloom:team-calendar-reminder-preferences:v1', JSON.stringify({
      enabled: 'yes', leadMinutes: 999_999, quietStart: '25:30', quietEnd: '<script>',
    }));
    expect(readTeamReminderPreferences(window.localStorage)).toEqual(DEFAULT_TEAM_REMINDER_PREFERENCES);

    const first = loadTeamReminderState(window.localStorage, scope, at('2026-12-05T08:00:00.000Z'));
    const same = loadTeamReminderState(window.localStorage, scope, at('2026-12-05T09:00:00.000Z'));
    const peer = loadTeamReminderState(window.localStorage, { ...scope, memberId: otherMember },
      at('2026-12-05T09:00:00.000Z'));
    expect(first.activatedAt).toBe('2026-12-05T08:00:00.000Z');
    expect(same.activatedAt).toBe(first.activatedAt);
    expect(peer.activatedAt).toBe('2026-12-05T09:00:00.000Z');
    expect(JSON.stringify(window.localStorage)).not.toContain('Synthetic meeting');
    clearTeamReminderState(window.localStorage, scope);
    expect(loadTeamReminderState(window.localStorage, scope, at('2026-12-05T09:05:00.000Z')).activatedAt)
      .toBe('2026-12-05T09:05:00.000Z');
    expect(loadTeamReminderState(window.localStorage, { ...scope, memberId: otherMember },
      at('2026-12-05T09:10:00.000Z')).activatedAt).toBe(peer.activatedAt);
  });

  it('derives only current, authorized, uncancelled meetings with explicit current membership', () => {
    const state = loadTeamReminderState(window.localStorage, scope, at('2026-12-05T08:00:00.000Z'));
    const all = [meeting(), meeting({ id: '66666666-6666-4666-8666-666666666666',
      participantIds: [] }), meeting({ id: '77777777-7777-4777-8777-777777777777',
      participantIds: [otherMember] }), meeting({ id: '88888888-8888-4888-8888-888888888888',
      cancelledAt: '2026-12-05T09:00:00.000Z' }), meeting({ id: '99999999-9999-4999-8999-999999999999',
      projectId: otherMember }), meeting({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      startsAt: '2026-12-05T07:00:00.000Z' })];
    const found = dueTeamReminders(all, scope, noQuiet, state,
      at('2026-12-05T09:50:00.000Z'));
    // An empty roster may mean all original participants were revoked; it is not project-wide consent.
    expect(found.map((item) => item.event.id)).toEqual(['55555555-5555-4555-8555-555555555555']);
    expect(found[0]?.dueAt).toBe('2026-12-05T09:45:00.000Z');
    expect(found[0]?.late).toBe(false);
    expect(dueTeamReminders(all, scope, { ...DEFAULT_TEAM_REMINDER_PREFERENCES, enabled: false }, state,
      at('2026-12-05T09:50:00.000Z'))).toEqual([]);
  });

  it('defers through local quiet hours and catches up once after an offline interval', () => {
    const state = loadTeamReminderState(window.localStorage, scope, at('2026-12-04T18:00:00.000Z'));
    const nightEvent = meeting({ startsAt: new Date(2026, 11, 5, 23, 0).toISOString(),
      endsAt: new Date(2026, 11, 6, 0, 0).toISOString() });
    const beforeQuietEnd = dueTeamReminders([nightEvent], scope, DEFAULT_TEAM_REMINDER_PREFERENCES,
      state, new Date(2026, 11, 6, 7, 59));
    expect(beforeQuietEnd).toEqual([]);
    const afterQuietEnd = dueTeamReminders([nightEvent], scope, DEFAULT_TEAM_REMINDER_PREFERENCES,
      state, new Date(2026, 11, 6, 8, 0));
    expect(afterQuietEnd).toHaveLength(1);
    expect(new Date(afterQuietEnd[0]!.dueAt).getHours()).toBe(8);
    expect(afterQuietEnd[0]!.late).toBe(true);
    const dismissed = dismissTeamReminder(window.localStorage, scope, state, afterQuietEnd[0]!.key);
    expect(dueTeamReminders([nightEvent], scope, DEFAULT_TEAM_REMINDER_PREFERENCES,
      loadTeamReminderState(window.localStorage, scope, new Date(2026, 11, 6, 8, 1)),
      new Date(2026, 11, 6, 8, 1))).toEqual([]);
    expect(dismissed.dismissed).toContain(afterQuietEnd[0]!.key);
    expect(dueTeamReminders([nightEvent], scope, DEFAULT_TEAM_REMINDER_PREFERENCES,
      state, new Date(new Date(nightEvent.startsAt).getTime() + 24 * 60 * 60 * 1000))).toEqual([]);
  });

  it('does not deliver an overdue authorized reminder when the app returns during quiet hours', () => {
    const state = loadTeamReminderState(window.localStorage, scope, new Date(2026, 11, 5, 20, 0));
    const start = new Date(2026, 11, 5, 22, 5);
    const event = meeting({ startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 30 * 60_000).toISOString() });
    // The source is due at 21:50, before quiet hours. A late app poll at 23:00
    // must not bypass the member's 22:00–08:00 delivery preference.
    expect(dueTeamReminders([event], scope, DEFAULT_TEAM_REMINDER_PREFERENCES,
      state, new Date(2026, 11, 5, 21, 55))).toHaveLength(1);
    expect(dueTeamReminders([event], scope, DEFAULT_TEAM_REMINDER_PREFERENCES,
      state, new Date(2026, 11, 5, 23, 0))).toEqual([]);
    const afterQuiet = dueTeamReminders([event], scope, DEFAULT_TEAM_REMINDER_PREFERENCES,
      state, new Date(2026, 11, 6, 8, 0));
    expect(afterQuiet).toHaveLength(1);
    expect(afterQuiet[0]?.late).toBe(true);
  });

  it('snoozes an event and treats a changed start as a new schedule without reusing the old dismissal', () => {
    const state = loadTeamReminderState(window.localStorage, scope, at('2026-12-05T08:00:00.000Z'));
    const first = dueTeamReminders([meeting()], scope, noQuiet,
      state, at('2026-12-05T09:50:00.000Z'));
    expect(first).toHaveLength(1);
    const snoozed = snoozeTeamReminder(window.localStorage, scope, state, first[0]!.key,
      at('2026-12-05T10:05:00.000Z'));
    expect(dueTeamReminders([meeting()], scope, noQuiet,
      snoozed, at('2026-12-05T10:00:00.000Z'))).toEqual([]);
    expect(dueTeamReminders([meeting()], scope, noQuiet,
      loadTeamReminderState(window.localStorage, scope, at('2026-12-05T10:05:00.000Z')),
      at('2026-12-05T10:05:00.000Z'))[0]?.late).toBe(true);
    const dismissed = dismissTeamReminder(window.localStorage, scope, snoozed, first[0]!.key);
    const rescheduled = meeting({ startsAt: '2026-12-05T11:00:00.000Z',
      endsAt: '2026-12-05T12:00:00.000Z', revision: 2 });
    expect(dueTeamReminders([rescheduled], scope, noQuiet,
      dismissed, at('2026-12-05T10:50:00.000Z'))).toHaveLength(1);
  });

  it('observes both occurrences of a repeated local quiet hour without delivering a later reminder early', () => {
    const previous = process.env.TZ;
    try {
      process.env.TZ = 'Europe/Berlin';
      const state = loadTeamReminderState(null, scope, at('2026-10-24T05:30:00Z'));
      const preferences = { ...DEFAULT_TEAM_REMINDER_PREFERENCES, quietEnd: '02:30' };
      const lastNight = meeting({ startsAt: '2026-10-24T19:40:00.000Z', endsAt: '2026-10-24T20:30:00.000Z' });
      const later = meeting({ startsAt: '2026-10-25T01:30:00.000Z', endsAt: '2026-10-25T02:30:00.000Z' });
      const due = (item: TeamCalendarEvent, hhmm: string) => dueTeamReminders([item], scope, preferences,
        state, at('2026-10-25T' + hhmm + ':00Z'));
      expect(due(lastNight, '00:15')).toEqual([]); // 02:15 CEST
      expect(due(lastNight, '01:15')).toEqual([]); // 02:15 CET
      expect(due(lastNight, '01:30')).toHaveLength(1);
      expect(due(later, '00:45')).toEqual([]); // The earlier 02:30 is before the scheduled reminder.
      expect(due(later, '01:29')).toEqual([]);
      expect(due(later, '01:30')[0]?.dueAt).toBe('2026-10-25T01:30:00.000Z');
      const spring = meeting({ startsAt: '2026-03-29T00:55:00.000Z', endsAt: '2026-03-29T02:30:00.000Z' });
      const morning = dueTeamReminders([spring], scope, preferences, loadTeamReminderState(null, scope,
        at('2026-03-28T15:00:00Z')), at('2026-03-29T01:00:00Z'));
      expect(morning[0]?.dueAt).toBe('2026-03-29T01:00:00.000Z'); // 02:30 did not exist.
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });

  it('keeps quiet-end wall time stable across a spring calendar boundary', () => {
    const quietStart = new Date(2026, 2, 29, 1, 45);
    const start = new Date(2026, 2, 30, 0, 0);
    const event = meeting({ startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 60 * 60 * 1000).toISOString() });
    const preferences = { ...DEFAULT_TEAM_REMINDER_PREFERENCES,
      leadMinutes: 1440 as const, quietStart: '22:00', quietEnd: '08:00' };
    const baseline = loadTeamReminderState(window.localStorage, scope, new Date(2026, 2, 28, 0, 0));
    // The local date crosses a daylight-saving boundary in Europe/Berlin. The reminder keeps a wall-clock 08:00.
    expect(dueTeamReminders([event], scope, preferences, baseline, quietStart)).toEqual([]);
    const due = dueTeamReminders([event], scope, preferences, baseline, new Date(2026, 2, 29, 8, 1));
    expect(due).toHaveLength(1);
    expect(new Date(due[0]!.dueAt).getHours()).toBe(8);
    expect(new Date(due[0]!.dueAt).getDate()).toBe(29);
  });

  it('settles what is due about an opened event, but not a later reminder or the decision about a card', () => {
    const early = at('2026-12-05T08:00:00.000Z'), due = at('2026-12-05T09:50:00.000Z');
    const read = () => loadTeamReminderState(window.localStorage, scope);
    loadTeamReminderState(window.localStorage, scope, early);
    settleTeamEvent(window.localStorage, scope, meeting({ revision: 2 }), noQuiet, early);
    expect(read()).toMatchObject({ dismissed: [], heard: [{ id: meeting().id, revision: 2 }] });
    const review = meeting({ id: '66666666-6666-4666-8666-666666666666', kind: 'review', cardId: '77777777-7777-4777-8777-777777777777' });
    for (const event of [meeting({ revision: 2 }), review, { ...review, id: '88888888-8888-4888-8888-888888888888', cardId: null }])
      settleTeamEvent(window.localStorage, scope, event, noQuiet, due);
    expect(read().heard).toHaveLength(3);
    expect(dueTeamReminders([meeting(), review], scope, noQuiet, read(), due).map(({ event }) => event.id)).toEqual([review.id]);
    expect(read().dismissed).toHaveLength(2);
    expect(() => settleTeamEvent(null, scope, meeting(), noQuiet, due)).not.toThrow();
  });

  it('collects finished reminders of every team even if one saved entry is damaged', () => {
    const other = { ...scope, workspaceId: '66666666-6666-4666-8666-666666666666' };
    const first = `${meeting().id}@${meeting().startsAt}`;
    const second = `77777777-7777-4777-8777-777777777777@${meeting().startsAt}`;
    window.localStorage.setItem('unrelated', '{');
    dismissTeamReminder(window.localStorage, scope, loadTeamReminderState(window.localStorage, scope), first);
    window.localStorage.setItem('branchloom:team-calendar-reminders:v1:damaged', '{');
    snoozeTeamReminder(window.localStorage, other, loadTeamReminderState(window.localStorage, other), second, at('2026-12-05T10:30:00.000Z'));
    // Windows neither repeats what the person settled nor what stood in the open bell.
    readTeamEvent(window.localStorage, other, meeting({ revision: 2 }));
    const { id, startsAt, endsAt } = meeting();
    for (const order of [0, 1]) {
      const keys = Array.from({ length: window.localStorage.length }, (_, index) => window.localStorage.key(index)!);
      if (order) keys.reverse();
      expect(allTeamReminderMarks({ length: keys.length, key: (index) => keys[index] ?? null,
        getItem: (key) => window.localStorage.getItem(key) })).toEqual({ dismissed: [first], snoozed: { [second]: '2026-12-05T10:30:00.000Z' }, heard: [{ id, startsAt, endsAt, revision: 2 }] });
    }
    expect(allTeamReminderMarks(null)).toEqual({ dismissed: [], snoozed: {}, heard: [] });
  });
});

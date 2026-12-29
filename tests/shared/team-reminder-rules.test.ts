import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanKnownTeamEvents, cleanTeamReminderMarks, DEFAULT_TEAM_REMINDER_PREFERENCES, hearEvent, teamEventChanges,
  teamReminderDeliveryAt, type KnownTeamEvent } from '../../src/shared/team-reminder-rules';
import type { TeamCalendarEvent } from '../../src/shared/team-calendar';

const zone = process.env.TZ;
beforeEach(() => { process.env.TZ = 'Europe/Berlin'; });
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

const preferences = { ...DEFAULT_TEAM_REMINDER_PREFERENCES, leadMinutes: 60 as const };
const at = (startsAt: string, snoozedUntil?: string, patch = {}) =>
  teamReminderDeliveryAt(startsAt, { ...preferences, ...patch }, snoozedUntil).toISOString();

describe('team reminder delivery time', () => {
  it('uses the lead time outside quiet hours', () => {
    expect(at('2026-12-22T13:00:00.000Z')).toBe('2026-12-22T12:00:00.000Z');
  });

  it('moves a reminder from quiet hours to their end', () => {
    // 08:30 in Berlin with one hour of lead falls into the default quiet hours until 08:00.
    expect(at('2026-12-22T07:30:00.000Z')).toBe('2026-12-22T07:00:00.000Z');
  });

  it('keeps local quiet hours across both clock changes', () => {
    // 08:30 local time on the first summer day and on the first winter day.
    expect(at('2027-03-28T06:30:00.000Z')).toBe('2027-03-28T06:00:00.000Z');
    expect(at('2026-10-25T07:30:00.000Z')).toBe('2026-10-25T07:00:00.000Z');
  });

  it('never delivers a snoozed reminder before the chosen time', () => {
    expect(at('2026-12-22T13:00:00.000Z', '2026-12-22T12:25:00.000Z')).toBe('2026-12-22T12:25:00.000Z');
    expect(at('2026-12-22T13:00:00.000Z', '2026-12-22T11:00:00.000Z')).toBe('2026-12-22T12:00:00.000Z');
  });
});

describe('changes that a participant has not heard of', () => {
  const id = '44444444-4444-4444-8444-444444444444', other = '66666666-6666-4666-8666-666666666666';
  const scope = { workspaceId: '11111111-1111-4111-8111-111111111111', projectId: '22222222-2222-4222-8222-222222222222', memberId: '33333333-3333-4333-8333-333333333333' };
  const now = new Date('2026-12-22T08:00:00.000Z'), hour = (start: number) => `2026-12-22T${String(start).padStart(2, '0')}:00:00.000Z`;
  const event = (start: number, revision: number, patch: Partial<TeamCalendarEvent> = {}) => ({ id, projectId: scope.projectId, participantIds: [scope.memberId],
    startsAt: hour(start), endsAt: hour(start + 1), revision, cancelledAt: null, ...patch }) as TeamCalendarEvent;
  const known = (start: number, revision: number): KnownTeamEvent => ({ id, startsAt: hour(start), endsAt: hour(start + 1), revision });
  /** What is told, and what is known without being told. */
  const compare = (events: TeamCalendarEvent[], before: KnownTeamEvent[], heard: KnownTeamEvent[] = [], at = now) => {
    const { known, changes } = teamEventChanges(events, scope, before, heard, at);
    return { known, told: changes.map(({ event, was }) => [event.cancelledAt ? 'cancelled' : event.startsAt, was]) };
  };

  it('learns a new event, a new end and a move back without a word', () => {
    expect(compare([event(10, 1)], [])).toEqual({ told: [], known: [known(10, 1)] });
    expect(compare([event(10, 3, { endsAt: hour(12) })], [known(10, 1)])).toEqual({ told: [], known: [{ ...known(10, 3), endsAt: hour(12) }] });
    expect(compare([event(10, 2, { cancelledAt: hour(7) })], [])).toEqual({ told: [], known: [known(10, 2)] });
  });

  it('keeps the known time until somebody was told', () => {
    expect(compare([event(14, 2)], [known(10, 1)])).toEqual({ told: [[hour(14), hour(10)]], known: [known(10, 1)] });
    // Moved twice in between.
    expect(compare([event(16, 3)], [known(10, 1)]).told).toEqual([[hour(16), hour(10)]]);
    expect(compare([event(14, 2, { cancelledAt: hour(7) })], [known(10, 1)]).told).toEqual([['cancelled', hour(10)]]);
  });

  it('leaves out what the person heard here and tells the next change', () => {
    const heard = [known(14, 2), { ...known(9, 5), id: other }];
    expect(compare([event(14, 2)], [known(10, 1)], heard)).toEqual({ told: [], known: [known(14, 2)] });
    // Only the title changed after that.
    expect(compare([event(14, 3)], [known(10, 1)], heard)).toEqual({ told: [], known: [known(14, 3)] });
    expect(compare([event(10, 3)], [known(10, 1)], heard)).toEqual({ told: [[hour(10), hour(14)]], known: [known(14, 2)] });
    expect(compare([event(10, 4)], [known(12, 3)], heard).told).toEqual([[hour(10), hour(12)]]);
    // The person created it here, and it moved before the first read.
    expect(compare([event(10, 3)], [], heard).told).toEqual([[hour(10), hour(14)]]);
  });

  it('says nothing about an event of others or one that nobody expects any more', () => {
    expect(compare([event(14, 2, { participantIds: [] }), event(14, 2, { projectId: other })], [known(10, 1)])).toEqual({ told: [], known: [known(10, 1)] });
    const late = new Date(hour(11));
    expect(compare([event(10, 2, { cancelledAt: hour(7) })], [known(10, 1)], [], late).told).toEqual([]);
    expect(compare([event(9, 2)], [known(8, 1)], [], late).told).toEqual([]);
    // It took place earlier than this person knows. They would still come at two.
    expect(compare([event(9, 2)], [known(14, 1)], [], late).told).toEqual([[hour(9), hour(14)]]);
    // Moved to a later time after it should have taken place.
    expect(compare([event(14, 2)], [known(8, 1)], [], late).told).toEqual([[hour(14), hour(8)]]);
  });

  it('keeps an event that is missing from the answer, but not forever', () => {
    expect(compare([], [known(10, 1)]).known).toEqual([known(10, 1)]);
    expect(compare([], [known(10, 1)], [], new Date('2027-01-05T10:59:00.000Z')).known).toHaveLength(1);
    expect(compare([], [known(10, 1)], [], new Date('2027-01-05T11:00:00.000Z')).known).toEqual([]);
    // Nobody was told yet that it will take place after all.
    const months = { startsAt: '2027-02-10T10:00:00.000Z', endsAt: '2027-02-10T11:00:00.000Z' };
    expect(compare([event(10, 2, months)], [known(10, 1)], [], new Date('2027-02-09T10:00:00.000Z')))
      .toEqual({ told: [[months.startsAt, hour(10)]], known: [known(10, 1)] });
  });

  it('remembers the latest revision of each event', () => {
    const second = { ...known(12, 1), id: other };
    expect(hearEvent([known(10, 5)], known(14, 3))).toEqual([known(10, 5)]);
    expect(hearEvent([known(10, 5), second], event(14, 6, { title: 'Synthetic' }))).toEqual([second, known(14, 6)]);
  });

  it('drops damaged notes and takes over a plan of an older version', () => {
    expect(cleanKnownTeamEvents([null, 'x', { ...known(10, 1), endsAt: 'x' }, { ...known(10, 1), id: 'x' }, { id, startsAt: hour(10), endsAt: hour(11) }, { ...known(10, 1), title: 'Synthetic' }]))
      .toEqual([known(10, 0), known(10, 1)]);
    expect(cleanKnownTeamEvents('x')).toEqual([]);
    expect(cleanTeamReminderMarks({ heard: [known(10, 1), { id }] })).toEqual({ dismissed: [], snoozed: {}, heard: [known(10, 1)] });
    expect(cleanTeamReminderMarks({ heard: Array.from({ length: 501 }, (_, index) => known(10, index)) }).heard.map(({ revision }) => revision).slice(0, 2)).toEqual([1, 2]);
  });
});

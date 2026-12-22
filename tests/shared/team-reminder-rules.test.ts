import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_TEAM_REMINDER_PREFERENCES, teamReminderDeliveryAt } from '../../src/shared/team-reminder-rules';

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

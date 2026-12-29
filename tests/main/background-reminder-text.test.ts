import { afterEach, beforeEach, expect, it } from 'vitest';
import { changeText, reminderText, type ReminderFacts } from '../../src/main/background-reminder-text';
import type { TeamCalendarEvent } from '../../src/shared/team-calendar';

const zone = process.env.TZ;
beforeEach(() => { process.env.TZ = 'Europe/Berlin'; });
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

const facts: ReminderFacts = { startsAt: '2026-12-22T10:00:00.000Z', now: new Date('2026-12-22T09:45:00.000Z'),
  confirmed: { kind: 'review', title: 'Synthetic review' }, confirmedAt: '2026-12-22T09:45:00.000Z', locked: false };

it('speaks of a running event only after its first minute', () => {
  expect(reminderText('de', { ...facts, now: new Date('2026-12-22T10:00:00.500Z') }).body).toBe('Review um 11:00 Uhr');
  expect(reminderText('de', { ...facts, now: new Date('2026-12-22T10:01:00.000Z') }).body).toBe('Review läuft seit 11:00 Uhr');
});

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('keeps title and kind out of a hidden or unverified reminder in %s', (language) => {
  const open = reminderText(language, facts);
  expect(open.title).toBe('Synthetic review');
  expect(open.body).toMatch(/11:00/);
  const kind = open.body.replace(/[\d:].*$/, '').trim().split(' ')[0]!;
  for (const hidden of [reminderText(language, { ...facts, locked: true }), reminderText(language, { ...facts, confirmed: undefined })]) {
    expect(JSON.stringify(hidden)).not.toContain('Synthetic');
    expect(hidden.title).not.toContain(kind);
    expect(hidden.title).toMatch(/11:00/);
    expect(hidden.body.length).toBeGreaterThan(8);
  }
});

it('never says that an unverified event is taking place', () => {
  const text = reminderText('de', { ...facts, confirmed: undefined, now: new Date('2026-12-22T10:20:00.000Z') });
  expect(text.title).toBe('Teamtermin um 11:00 Uhr');
  expect(text.body).toContain('ließ sich nicht prüfen');
});

const event = { kind: 'review', title: 'Synthetic review', startsAt: '2026-12-22T13:00:00.000Z', cancelledAt: null } as TeamCalendarEvent;
const change = { event, was: facts.startsAt, now: facts.now, locked: false };

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('names the old and the new time in %s, and no title on a locked screen', (language) => {
  const cancelled = { ...change, event: { ...event, cancelledAt: '2026-12-22T09:00:00.000Z' } };
  const [moved, gone] = [changeText(language, change), changeText(language, cancelled)];
  expect([moved.title, gone.title]).toEqual(['Synthetic review', 'Synthetic review']);
  expect(moved.body).toMatch(language === 'en' ? /02:00 PM.*11:00 AM/ : /14:00.*11:00/);
  expect(gone.body).toMatch(/11:00/);
  expect(gone.body).not.toBe(moved.body);
  expect([moved.body, gone.body].join()).not.toMatch(/undefined|null|\$/);
  for (const [open, hidden] of [[moved, changeText(language, { ...change, locked: true })], [gone, changeText(language, { ...cancelled, locked: true })]] as const) {
    expect(JSON.stringify(hidden)).not.toContain('Synthetic');
    expect(hidden.title).not.toBe(open.body);
    expect(hidden.title).toMatch(/11:00/);
    expect(hidden.body).toBe(reminderText(language, { ...facts, locked: true }).body);
  }
});

it('uses the clock of the person and names a date only when it is not today or not the same', () => {
  const tomorrow = { ...event, startsAt: '2026-12-23T04:00:00.000Z' };
  expect(changeText('de', { ...change, event: tomorrow }).body).toBe('Verschoben: Review, 23. Dez., 05:00 Uhr statt heute, 11:00 Uhr');
  expect(changeText('de', { ...change, event: { ...tomorrow, startsAt: '2026-12-23T09:00:00.000Z' }, was: '2026-12-23T08:00:00.000Z' }).body)
    .toBe('Verschoben: Review, 23. Dez., 10:00 Uhr statt 09:00 Uhr');
  expect(changeText('de', { ...change, event: { ...event, startsAt: '2027-12-23T10:00:00.000Z' }, was: '2026-12-23T10:00:00.000Z' }).body)
    .toBe('Verschoben: Review, 23. Dez. 2027, 11:00 Uhr statt 23. Dez. 2026, 11:00 Uhr');
  process.env.TZ = 'America/New_York';
  // The same instants are still the evening before in New York.
  expect(changeText('de', { ...change, event: tomorrow }).body).toBe('Verschoben: Review, heute, 23:00 Uhr statt 05:00 Uhr');
});

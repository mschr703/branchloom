import { afterEach, beforeEach, expect, it } from 'vitest';
import { reminderText, type ReminderFacts } from '../../src/main/background-reminder-text';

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

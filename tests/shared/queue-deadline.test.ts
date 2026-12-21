import { describe, expect, it } from 'vitest';
import { isQueueTimeCommand, parseQueueDeadline, queueDurationHours, validateQueueDeadline } from '../../src/shared/queue-deadline';

describe('queue deadline commands', () => {
  const now = new Date(2026, 10, 26, 15, 30);

  it.each([
    ['Arbeite vier Stunden', 4], ['Hey, arbeite vier Stunden lang weiter.', 4], ['Arbeite 4 h', 4],
    ['Arbeite eine Stunde weiter', 1], ['Arbeite bitte 1 Stunde lang', 1], ['arbeite 1h', 1],
    ['Bitte arbeite acht Stunden!', 8], ['arbeite für 8 Stunden', 8], ['arbeite 8h weiter', 8],
    ['Work for one hour', 1], ['work 1 h', 1], ['Keep working for four hours', 4],
    ['work for 4h', 4], ['Continue working for eight hours.', 8], ['Please work 8 hours', 8],
  ] as const)('recognizes a bounded duration in “%s” without fixing a deadline before approval', (text, hours) => {
    expect(isQueueTimeCommand(text)).toBe(true);
    expect(queueDurationHours(text)).toBe(hours);
    expect(() => parseQueueDeadline(text, now)).toThrow();
  });

  it('does not turn unsupported durations, mixed requests or quoted commands into a queue preview', () => {
    for (const text of ['4h', 'arbeite 0 Stunden', 'arbeite 3h', 'arbeite 1,5 Stunden', 'work for 24 hours',
      'Arbeite vier Stunden bis 20 Uhr', 'work for 4h and push changes', 'Was macht „Arbeite vier Stunden“?']) {
      expect(queueDurationHours(text)).toBeNull();
      expect(isQueueTimeCommand(text)).toBe(false);
    }
    expect(isQueueTimeCommand('work until 20:00')).toBe(true);
    expect(isQueueTimeCommand('arbeite bis 25 Uhr')).toBe(true);
    expect(queueDurationHours('arbeite bis 4 Uhr')).toBeNull();
    expect(parseQueueDeadline('Work until tomorrow 08:30', now)).toBe(parseQueueDeadline('bis morgen 08:30', now));
  });

  it('reads a plain work-until request and a tomorrow request as local time', () => {
    const today = new Date(parseQueueDeadline('hey arbeite bis 20 Uhr', now));
    expect([today.getDate(), today.getHours(), today.getMinutes()]).toEqual([26, 20, 0]);
    const tomorrow = new Date(parseQueueDeadline('bis morgen 08:30 Uhr', now));
    expect([tomorrow.getDate(), tomorrow.getHours(), tomorrow.getMinutes()]).toEqual([27, 8, 30]);
  });

  it('selects the next occurrence of a bare time and rejects ambiguous or oversized windows', () => {
    const next = new Date(parseQueueDeadline('bis 08:00', now));
    expect([next.getDate(), next.getHours()]).toEqual([27, 8]);
    expect(() => parseQueueDeadline('bis irgendwann', now)).toThrow();
    expect(() => parseQueueDeadline('bis 25 Uhr', now)).toThrow();
    expect(() => parseQueueDeadline('bis heute 08 Uhr', now)).toThrow();
    expect(() => parseQueueDeadline('bis morgen 20 Uhr', now)).toThrow();
  });

  it('requires a canonical deadline within 24 hours', () => {
    const valid = new Date(now.getTime() + 60_000).toISOString();
    expect(validateQueueDeadline(valid, now.getTime())).toBe(valid);
    expect(() => validateQueueDeadline(valid.replace('.000Z', 'Z'), now.getTime())).toThrow();
    expect(() => validateQueueDeadline(new Date(now.getTime() + 25 * 3_600_000).toISOString(), now.getTime())).toThrow();
  });
});

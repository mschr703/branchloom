import { describe, expect, it } from 'vitest';
import { memberRunFreshness, memberRunReportLabel, UNCERTAIN_MEMBER_RUN_LABEL } from '../../src/renderer/member-run-freshness';

const reportAt = '2026-11-29T10:30:00.000Z';

describe('member run coordinator freshness', () => {
  it('uses the coordinator observation and only marks a running report stale after 45 seconds', () => {
    expect(memberRunFreshness('running', reportAt, '2026-11-29T10:30:45.000Z')).toBe('fresh');
    expect(memberRunFreshness('running', reportAt, '2026-11-29T10:30:45.001Z')).toBe('stale');
    expect(memberRunReportLabel('running', reportAt, '2026-11-29T10:30:45.001Z')).toBe(UNCERTAIN_MEMBER_RUN_LABEL);
  });

  it('does not treat future or malformed timestamps as proof the worker is fresh', () => {
    expect(memberRunFreshness('running', reportAt, '2026-11-29T10:29:59.999Z')).toBe('unknown');
    expect(memberRunFreshness('running', 'invalid', reportAt)).toBe('unknown');
    expect(memberRunFreshness('running', reportAt, 'invalid')).toBe('unknown');
    expect(memberRunReportLabel('running', 'invalid', reportAt)).toBe(UNCERTAIN_MEMBER_RUN_LABEL);
  });

  it('preserves reservation and dispatch labels regardless of elapsed time', () => {
    expect(memberRunReportLabel('reserved', reportAt, '2026-11-29T12:30:00.000Z')).toBe('Start reserviert');
    expect(memberRunReportLabel('dispatching', reportAt, '2026-11-29T12:30:00.000Z')).toBe('Start wird gemeldet');
  });

  it('keeps a stop request pending even when the previous heartbeat is stale', () => {
    expect(memberRunReportLabel('running', reportAt, '2026-11-29T12:30:00.000Z', reportAt))
      .toBe('Stopp angefordert · wartet auf Mitglied');
  });
});

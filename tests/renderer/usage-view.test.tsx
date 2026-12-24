import { describe, expect, it } from 'vitest';
import type { UsageSession, UsageSessionPage } from '../../src/shared/usage';
import { formatUsageDuration, projectUsage, recentUsageSessions, usageGroups, usageOrigin, usageOutcome, usageStart } from '../../src/renderer/usage-data';

const now = Date.parse('2026-11-24T12:00:00.000Z');
function session(id: string, state: UsageSession['state'], start: string, end: string | null, agentId = 'a', exitCode: number | null = null,
  source: Pick<UsageSession, 'origin' | 'workflowId' | 'workflowName'> = { origin: 'direct', workflowId: null, workflowName: null },
  card: Pick<UsageSession, 'cardId' | 'cardTitle'> = { cardId: `card-${id}`, cardTitle: `Task ${id}` }): UsageSession {
  return { id, state, agentId, startedAt: start, endedAt: end, exitCode, ...source, ...card };
}

describe('local usage aggregation', () => {
  it('counts complete stored runs beyond the snapshot size, with per-agent and day breakdown', () => {
    const page: UsageSessionPage = { truncated: false, sessions: [
      session('finished', 'exited', '2026-11-24T10:00:00.000Z', '2026-11-24T10:30:00.000Z'),
      session('failed', 'failed', '2026-11-23T10:00:00.000Z', '2026-11-23T10:05:00.000Z', 'b', 1),
      session('running', 'running', '2026-11-24T11:00:00.000Z', null),
      session('out of range', 'exited', '2026-11-10T10:00:00.000Z', '2026-11-10T11:00:00.000Z'),
    ] };
    const usage = projectUsage(page, now, 7);
    expect(usage).toMatchObject({ runs: 3, active: 1, failed: 1, stopped: 0, completed: 0, unknownOutcome: 1, knownDurationMs: 95 * 60_000, unknownDurationCount: 0 });
    expect(usageGroups(page, run => run.agentId, now, 7, 'runs').map(({ bars, ...group }) => ({ ...group, bars: [...bars.keys()] }))).toEqual([
      { value: 'a', runs: 2, durationMs: 90 * 60_000, unknownDurationCount: 0, active: 1, failed: 0, bars: ['2026-11-24'] },
      { value: 'b', runs: 1, durationMs: 5 * 60_000, unknownDurationCount: 0, active: 0, failed: 1, bars: ['2026-11-23'] },
    ]);
    expect(usage.days.slice(-2).map((day) => day.runs)).toEqual([1, 2]);
    expect(projectUsage(page, now, 30).runs).toBe(4);
  });

  it('separates queue, workflow, direct and historical unknown runs without guessing tokens', () => {
    const page: UsageSessionPage = { truncated: false, sessions: [
      session('queue', 'exited', '2026-11-24T08:00:00.000Z', '2026-11-24T08:30:00.000Z', 'a', 0,
        { origin: 'queue', workflowId: 'q', workflowName: 'Night queue' }),
      session('workflow', 'failed', '2026-11-24T09:00:00.000Z', '2026-11-24T09:10:00.000Z', 'a', 1,
        { origin: 'workflow', workflowId: 'w', workflowName: 'Review route' }),
      session('unknown', 'stopped', '2026-11-24T10:00:00.000Z', null, 'a', null,
        { origin: 'unknown', workflowId: null, workflowName: null }),
      session('inconsistent', 'exited', '2026-11-24T11:00:00.000Z', '2026-11-24T11:05:00.000Z', 'a', 0,
        { origin: 'workflow', workflowId: null, workflowName: null }),
    ] };
    const usage = projectUsage(page, now, 7);
    expect(page.sessions.map(usageOrigin)).toEqual(['queue', 'workflow', 'unknown', 'unknown']);
    expect(usage).toMatchObject({ completed: 2, failed: 1, stopped: 1, unknownOutcome: 0 });
    expect(usageGroups(page, run => run.workflowId ?? '', now, 7, 'runs')).toMatchObject([
      { value: '', runs: 2, durationMs: 5 * 60_000, unknownDurationCount: 1, failed: 0 },
      { value: 'q', runs: 1, durationMs: 30 * 60_000, failed: 0 },
      { value: 'w', runs: 1, durationMs: 10 * 60_000, failed: 1 },
    ]);
    expect('tokens' in usage).toBe(false);
    expect('cost' in usage).toBe(false);
  });

  it('does not invent duration for missing or invalid end times, or model tokens and cost', () => {
    const usage = projectUsage({ truncated: true, sessions: [
      session('missing end', 'stopped', '2026-11-24T10:00:00.000Z', null),
      session('bad end', 'failed', '2026-11-24T10:00:00.000Z', '2026-11-24T09:00:00.000Z'),
      session('nonzero exit', 'exited', '2026-11-24T10:00:00.000Z', '2026-11-24T10:00:30.000Z', 'a', 2),
      session('future', 'running', '2026-11-25T10:00:00.000Z', null),
    ] }, now, 7);
    expect(usage).toMatchObject({ truncated: true, runs: 3, active: 0, failed: 2, stopped: 1, knownDurationMs: 30_000, unknownDurationCount: 2 });
    expect('tokens' in usage).toBe(false);
    expect('cost' in usage).toBe(false);
    expect(formatUsageDuration(30_000)).toBe('30 s');
    expect(formatUsageDuration(61 * 60_000)).toBe('1 h 1 min');
  });

  it('keeps every outcome and missing duration apart without assuming a clean exit', () => {
    const page: UsageSessionPage = { truncated: false, sessions: [
      session('done', 'exited', '2026-11-24T08:00:00.000Z', '2026-11-24T08:03:00.000Z', 'a', 0),
      session('failed', 'exited', '2026-11-24T09:00:00.000Z', '2026-11-24T09:01:00.000Z', 'a', 2),
      session('stopped', 'stopped', '2026-11-24T10:00:00.000Z', null),
      session('unknown', 'exited', '2026-11-24T10:30:00.000Z', '2026-11-24T10:31:00.000Z'),
      session('active', 'running', '2026-11-24T11:00:00.000Z', null),
    ] };
    expect(projectUsage(page, now, 7)).toMatchObject({ runs: 5, completed: 1, failed: 1, stopped: 1, unknownOutcome: 1,
      active: 1, unknownDurationCount: 1, knownDurationMs: 65 * 60_000 });
    expect(usageGroups(page, run => run.agentId, now, 7, 'duration')).toMatchObject([{ value: 'a', runs: 5, failed: 1, active: 1, unknownDurationCount: 1, durationMs: 65 * 60_000 }]);
  });

  it('starts the selected number of complete local calendar days', () => {
    const start = usageStart(now, 7);
    expect(start.getHours()).toBe(0);
    expect(start.getMinutes()).toBe(0);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    expect(end.toDateString()).toBe(new Date(now).toDateString());
  });

  it('does not treat missing exit codes as successful and excludes stale or future runs from the recent list', () => {
    const page: UsageSessionPage = { truncated: false, sessions: [
      session('older', 'exited', '2026-11-10T10:00:00.000Z', '2026-11-10T11:00:00.000Z', 'a', 0),
      session('unknown', 'exited', '2026-11-24T09:00:00.000Z', '2026-11-24T09:10:00.000Z'),
      session('done', 'exited', '2026-11-24T10:00:00.000Z', '2026-11-24T10:10:00.000Z', 'a', 0),
      session('future', 'running', '2026-11-25T10:00:00.000Z', null),
    ] };
    expect(usageOutcome(page.sessions[1]!)).toBe('unknown');
    expect(usageOutcome(page.sessions[2]!)).toBe('completed');
    expect(recentUsageSessions(page, now, 7).map((item) => item.id)).toEqual(['done', 'unknown']);
    expect(projectUsage(page, now, 7)).toMatchObject({ runs: 2, completed: 1, unknownOutcome: 1 });
  });

  it('groups only stored task runs, preserving missing durations', () => {
    const direct = { origin: 'direct', workflowId: null, workflowName: null } as const;
    const card = { cardId: 'card-a', cardTitle: 'Review task' };
    const first = session('first', 'exited', '2026-11-24T10:00:00.000Z', '2026-11-24T10:10:00.000Z', 'a', 0, direct, card);
    const page: UsageSessionPage = { truncated: false, sessions: [first, first,
      session('second', 'failed', '2026-11-24T10:20:00.000Z', null, 'b', 1, direct, card),
      session('third', 'running', '2026-11-24T11:00:00.000Z', null, 'a', null, direct, card),
      session('other', 'exited', '2026-11-24T09:00:00.000Z', '2026-11-24T09:05:00.000Z', 'a'),
    ] };
    expect(usageGroups(page, run => run.cardId, now, 7, 'runs')).toMatchObject([
      { value: 'card-a', runs: 3, durationMs: 70 * 60_000, unknownDurationCount: 1, active: 1, failed: 1 },
      { value: 'card-other', runs: 1, durationMs: 5 * 60_000, unknownDurationCount: 0, active: 0, failed: 0 },
    ]);
  });
});

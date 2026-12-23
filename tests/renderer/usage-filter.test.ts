import { describe, expect, it } from 'vitest';
import type { UsageSession } from '../../src/shared/usage';
import { filterUsagePage, sortUsageRuns, usageFilterOptions } from '../../src/renderer/usage-filter';

const now = Date.parse('2026-11-24T12:00:00Z');
const run = (id: string, more: Partial<UsageSession>): UsageSession => ({ id, cardId: 'c1', cardTitle: 'Login', agentId: 'a', state: 'exited',
  startedAt: '2026-11-24T10:00:00Z', endedAt: '2026-11-24T10:10:00Z', exitCode: 0, origin: 'direct', workflowId: null, workflowName: null, ...more });
const sessions = [
  run('one', { launch: { provider: 'codex', model: 'gpt-a', effort: 'high' }, tokens: { inputTokens: 90, cachedInputTokens: null, outputTokens: 10 } }),
  run('two', { launch: { provider: 'codex', model: 'gpt-b', effort: null }, cardId: 'c2', cardTitle: 'Ärger', startedAt: '2026-11-24T09:00:00Z', exitCode: 1,
    endedAt: '2026-11-24T09:01:00Z', tokens: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 } }),
  run('three', { launch: { provider: 'claude', model: null, effort: null }, agentId: 'b', startedAt: '2026-11-24T08:00:00Z', endedAt: null, state: 'stopped',
    origin: 'workflow', workflowId: 'w', workflowName: 'Umsetzen' }),
  run('old', { startedAt: '2026-11-24T07:00:00Z', endedAt: '2026-11-24T07:30:00Z' }),
];
const page = { sessions, truncated: false };
const ids = (list: UsageSession[]) => list.map(item => item.id);

describe('usage filters', () => {
  it('combines filters and can ask for runs where a value was never recorded', () => {
    expect(ids(filterUsagePage(page, {}).sessions)).toEqual(['one', 'two', 'three', 'old']);
    expect(ids(filterUsagePage(page, { provider: 'codex', outcome: 'failed' }).sessions)).toEqual(['two']);
    expect(ids(filterUsagePage(page, { model: '' }).sessions)).toEqual(['three', 'old']);
    expect(ids(filterUsagePage(page, { workflow: 'w' }).sessions)).toEqual(['three']);
    expect(ids(filterUsagePage(page, { card: 'c2', agent: 'b' }).sessions)).toEqual([]);
    expect(filterUsagePage({ sessions, truncated: true }, { provider: 'codex' }).truncated).toBe(true);
  });

  it('offers only values that occur with the other filters, and keeps the chosen one', () => {
    expect(usageFilterOptions(page, {}, 'provider')).toEqual([{ value: 'codex', runs: 2 }, { value: 'claude', runs: 1 }, { value: '', runs: 1 }]);
    expect(usageFilterOptions(page, { provider: 'codex' }, 'model')).toEqual([{ value: 'gpt-a', runs: 1 }, { value: 'gpt-b', runs: 1 }]);
    expect(usageFilterOptions(page, { provider: 'claude', model: 'gpt-a' }, 'model')).toEqual([{ value: '', runs: 1 }, { value: 'gpt-a', runs: 0 }]);
  });
});

describe('usage table order', () => {
  it('sorts by any column in both directions and always puts missing readings last', () => {
    expect(ids(sortUsageRuns(sessions, { key: 'start', down: true }, now))).toEqual(['one', 'two', 'three', 'old']);
    expect(ids(sortUsageRuns(sessions, { key: 'tokens', down: true }, now))).toEqual(['one', 'two', 'three', 'old']);
    expect(ids(sortUsageRuns(sessions, { key: 'tokens', down: false }, now))).toEqual(['two', 'one', 'three', 'old']);
    expect(ids(sortUsageRuns(sessions, { key: 'duration', down: true }, now))).toEqual(['old', 'one', 'two', 'three']);
    expect(ids(sortUsageRuns(sessions, { key: 'duration', down: false }, now))).toEqual(['two', 'one', 'old', 'three']);
    expect(ids(sortUsageRuns(sessions, { key: 'task', down: false }, now))[0]).toBe('two');
    expect(sessions[0]!.id).toBe('one');
  });
});

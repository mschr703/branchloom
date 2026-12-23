import { expect, it, vi } from 'vitest';
import type { TeamActiveMemberRunReport, TeamMemberRunEvent } from '../../src/main/team-workspace';
import { runCoverage, sortTeamRuns, type TeamRun } from '../../src/renderer/team-run-usage';
import { loadRunHistory, teamUsageRuns } from '../../src/renderer/team-usage';
import { usageOutcome, usageRunDurationMs } from '../../src/renderer/usage-data';
import { sortUsageRuns } from '../../src/renderer/usage-filter';
import type { ProjectHistory } from '../../src/renderer/team-project-activity';

const origin = Date.parse('2026-03-10T12:00:00Z');
const at = (minutes: number) => new Date(origin + 60_000 * minutes).toISOString();
const names: Record<string, string> = { ada: 'Ada', bo: 'Bo', cem: 'Cem' };
const event = (sequence: number, runId: string, kind: TeamMemberRunEvent['kind'], minutes: number, actorId = 'ada', cardId = 'beds'): TeamMemberRunEvent =>
  ({ sequence, runId, kind, occurredAt: at(minutes), projectId: 'garden', cardId, cardTitle: cardId, actorId, actorName: names[actorId]! });
const live = (runId: string, updated: number, actorId = 'bo', cardId = 'beds'): TeamActiveMemberRunReport =>
  ({ runId, cardId, cardTitle: cardId, actorId, actorName: names[actorId]!, state: 'running', updatedAt: at(updated), stopRequestedAt: null });
const history = (events: TeamMemberRunEvent[], runs: TeamActiveMemberRunReport[] = [], hasMore = false): ProjectHistory =>
  ({ events, hasMore, active: { runs, truncated: false, observedAt: at(0) } });
const cards = [{ id: 'beds', title: 'Beds' }, { id: 'paths', title: 'Paths' }];

it('turns reported runs into usage runs of a person without inventing figures', () => {
  const runs = teamUsageRuns(history([
    event(1, 'won', 'running', -60), event(2, 'won', 'succeeded', -45),
    event(3, 'lost', 'running', -40, 'bo', 'paths'), event(4, 'lost', 'failed', -30, 'bo', 'paths'),
    event(5, 'settled', 'running', -28), event(6, 'settled', 'owner_resolved', -20, 'cem'),
    event(7, 'working', 'running', -10, 'bo'), event(8, 'silent', 'running', -9, 'bo'),
    event(9, 'hidden', 'running', -8, 'bo', 'secret'),
  ], [live('working', 0), live('silent', -5)]), cards);
  const row = (id: string) => runs.find(run => run.id === id)!;
  expect(runs.map(run => run.id)).toEqual(['silent', 'working', 'settled', 'lost', 'won']);
  expect(row('won')).toEqual({ id: 'won', cardId: 'beds', cardTitle: 'Beds', agentId: 'ada', state: 'exited', exitCode: 0,
    startedAt: at(-60), endedAt: at(-45), origin: 'unknown', workflowId: null, workflowName: null });
  expect(runs.map(run => [run.id, run.agentId, usageOutcome(run), usageRunDurationMs(run, origin)])).toEqual([
    // A device that stopped reporting may be done. Its state is not known.
    ['silent', 'bo', 'unknown', null], ['working', 'bo', 'running', 600_000],
    ['settled', 'ada', 'unknown', null], ['lost', 'bo', 'failed', 600_000], ['won', 'ada', 'completed', 900_000],
  ]);
});

it('leaves out a run that began before the loaded reports, and marks one whose start was never reported', () => {
  const reports = [event(5, 'older', 'succeeded', -30), event(6, 'new', 'running', -20),
    event(7, 'broken', 'dispatching', -11), event(8, 'broken', 'failed', -10)];
  const load = (more: boolean) => teamUsageRuns(history(reports, [live('ancient', 0)], more), cards);
  const rows = (more: boolean) => load(more)
    .map(run => [run.id, run.startMissing ? 'missing' : run.startedAt]);
  // The device never confirmed the start of the broken run. Its assignment is loaded, so nothing older can hold it.
  expect(rows(true)).toEqual([['broken', 'missing'], ['new', at(-20)]]);
  expect(rows(false)).toEqual([['ancient', 'missing'], ['broken', 'missing'], ['new', at(-20)], ['older', 'missing']]);
  // Without a start there is no run time either, and nothing to sort by.
  expect(load(false).map(run => usageRunDurationMs(run, origin + 5_000))).toEqual([null, null, null, null]);
  expect(sortUsageRuns(load(false), { key: 'start', down: false }, origin).map(run => run.id)[0]).toBe('new');
});

it('loads older pages only until the period is covered', async () => {
  const pages = [
    { events: [event(7, 'c', 'running', -10)], hasMore: true },
    { events: [event(5, 'b', 'running', -100)], hasMore: true },
    { events: [event(3, 'a', 'running', -1_000)], hasMore: true },
  ];
  const read = vi.fn(async (before?: number) => before === undefined ? pages[0]! : pages.find(page => page.events[0]!.sequence < before)!);
  const loaded = await loadRunHistory(null, Date.parse(at(-500)), read, 10);
  expect(read.mock.calls.map(call => call[0])).toEqual([undefined, 7, 5]);
  expect(loaded).toMatchObject({ complete: true, hasMore: true });
  expect(loaded.events.map(item => item.sequence)).toEqual([3, 5, 7]);
  // A refresh reads the newest page alone.
  read.mockClear();
  await loadRunHistory(loaded, Date.parse(at(-500)), read, 10);
  expect(read.mock.calls.map(call => call[0])).toEqual([undefined]);
  // A limit ends the search and says so.
  read.mockClear();
  expect(await loadRunHistory(null, Date.parse(at(-500)), read, 1)).toMatchObject({ complete: false, hasMore: true });
  expect(read).toHaveBeenCalledTimes(2);
  // A page can hold no visible report. Without one there is no place to go on from.
  const blank = vi.fn(async (before?: number) => ({ events: before === undefined ? pages[0]!.events : [], hasMore: true }));
  expect(await loadRunHistory(null, Date.parse(at(-500)), blank, 10)).toMatchObject({ complete: false });
  expect(blank).toHaveBeenCalledTimes(2);
  expect(await loadRunHistory(null, 0, async () => ({ events: [], hasMore: true }), 10)).toMatchObject({ complete: false });
  expect(await loadRunHistory(null, 0, async () => ({ events: [], hasMore: false }), 10)).toMatchObject({ complete: true });
});

it('sorts usage runs by the name of the person', () => {
  const runs = teamUsageRuns(history([event(1, 'a', 'running', -9, 'bo'), event(2, 'b', 'running', -8, 'ada'), event(3, 'c', 'running', -7, 'cem')]), cards);
  const order = (down: boolean) => sortUsageRuns(runs, { key: 'person', down }, origin, new Map(Object.entries(names))).map(run => run.id).join('');
  expect([order(false), order(true)]).toEqual(['bac', 'cab']);
});

it('counts the members behind the runs and names everyone without one', () => {
  const members = [{ id: 'ada', displayName: 'Ada' }, { id: 'bo', displayName: 'Bo' }, { id: 'cem', displayName: 'Cem' }];
  const ran = (...ids: string[]) => ids.map(id => ({ id, name: names[id] ?? 'Dora' }));
  expect(runCoverage(members, ran('bo', 'ada', 'bo'), 'de')).toEqual({ included: 2, total: 3, without: ['Cem'], former: [] });
  expect(runCoverage(members, ran('dora', 'bo'), 'de')).toEqual({ included: 1, total: 3, without: ['Ada', 'Cem'], former: ['Dora'] });
  expect(runCoverage(members, [], 'de')).toEqual({ included: 0, total: 3, without: ['Ada', 'Bo', 'Cem'], former: [] });
});

it('sorts team runs by every column and keeps a missing value at the end', () => {
  const run = (runId: string, person: string, cardId: string, startedAt: number | null, durationMs: number | null, result: TeamRun['result']): TeamRun =>
    ({ runId, cardId, person: { id: person, name: names[person]! }, startedAt, endedAt: null, durationMs, result, at: startedAt ?? 9 });
  const runs = [run('x', 'bo', 'paths', 3, null, 'open'), run('y', 'ada', 'beds', null, 50, 'succeeded'), run('z', 'cem', 'beds', 1, 70, 'failed')];
  const order = (key: Parameters<typeof sortTeamRuns>[1]['key'], down: boolean) =>
    sortTeamRuns(runs, { key, down }, new Map(cards.map(card => [card.id, card.title])), 'de').map(item => item.runId).join('');
  expect([order('start', true), order('start', false)]).toEqual(['xzy', 'zxy']);
  expect([order('duration', true), order('duration', false)]).toEqual(['zyx', 'yzx']);
  expect([order('person', false), order('person', true)]).toEqual(['yxz', 'zxy']);
  expect(order('card', true)).toBe('xyz');
  // Results keep a useful order, not the one of their names.
  expect(order('result', false)).toBe('yzx');
});

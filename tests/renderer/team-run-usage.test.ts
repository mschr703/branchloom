import { expect, it } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamActiveMemberRunPage, TeamMemberRunEvent } from '../../src/main/team-workspace';
import { mergeRunEvents, runsByPerson, runWorkers, teamRuns, withWorker } from '../../src/renderer/team-run-usage';
import type { ProjectEvent, TeamGitEvent } from '../../src/renderer/team-project-activity';

const origin = Date.parse('2026-03-10T12:00:00Z');
const at = (seconds: number) => new Date(origin + 1000 * seconds).toISOString();
const board = { cards: [{ id: 'beds' }, { id: 'paths' }], observedAt: at(0) } as unknown as CollaborativeTeamBoard;
const event = (sequence: number, runId: string, kind: TeamMemberRunEvent['kind'], seconds: number,
  extra: Partial<TeamMemberRunEvent> = {}): TeamMemberRunEvent => ({
  sequence, runId, kind, occurredAt: at(seconds), projectId: 'garden', cardId: 'beds', cardTitle: 'Beds',
  actorId: 'ada', actorName: 'Ada', ...extra,
});
const active = (extra: Partial<TeamActiveMemberRunPage> = {}): TeamActiveMemberRunPage =>
  ({ observedAt: at(0), runs: [], truncated: false, ...extra });
const history = (events: TeamMemberRunEvent[], open = active()) => ({ events, hasMore: false, active: open });
const bo = { actorId: 'bo', actorName: 'Bo' };

it('names the person who ran the agent, never the admin who stopped or resolved the run', () => {
  const { runs } = teamRuns(history([
    event(1, 'one', 'running', -600), event(2, 'one', 'stop_requested', -300, bo), event(3, 'one', 'failed', -290),
    event(4, 'two', 'running', -200), event(5, 'two', 'owner_resolved', -100, bo),
    // Its start is on an older page, only the resolution of the owner is loaded.
    event(6, 'three', 'owner_resolved', -50, bo),
  ]), board);
  expect(runs.map(run => [run.runId, run.person?.name, run.result, run.durationMs])).toEqual([
    ['two', 'Ada', 'resolved', null], ['one', 'Ada', 'failed', 310_000],
  ]);
});

it('measures only from a reported start to a reported end', () => {
  const { runs } = teamRuns(history([
    event(1, 'whole', 'running', -900), event(2, 'whole', 'succeeded', -600),
    event(3, 'late', 'succeeded', -500),
    event(4, 'reversed', 'running', -400), event(5, 'reversed', 'succeeded', -450),
    event(6, 'open', 'running', -60),
  ], active({ runs: [{ runId: 'open', cardId: 'beds', cardTitle: 'Beds', actorId: 'ada', actorName: 'Ada',
    state: 'running', updatedAt: at(-5), stopRequestedAt: null }] })), board);
  expect(Object.fromEntries(runs.map(run => [run.runId, run.durationMs])))
    .toEqual({ whole: 300_000, late: null, reversed: null, open: null });
  expect(runs[0]).toMatchObject({ runId: 'open', result: 'open', at: origin - 60_000 });
  expect(runs.find(run => run.runId === 'late')).toMatchObject({ startedAt: null, at: origin - 500_000 });
});

it('does not count a reservation as a run and leaves out hidden cards and reports from the future', () => {
  const result = teamRuns(history([
    event(1, 'cancelled', 'reserved', -90), event(2, 'cancelled', 'cancelled', -80),
    event(3, 'expired', 'reserved', -70), event(4, 'expired', 'dispatching', -65), event(5, 'expired', 'expired', -60),
    event(6, 'waiting', 'reserved', -30),
    event(7, 'hidden', 'running', -50, { cardId: 'secret' }), event(8, 'hidden', 'succeeded', -40, { cardId: 'secret' }),
    event(9, 'future', 'running', 30),
  ]), board);
  expect(result.runs).toEqual([]);
  expect(result.unstarted.map(run => run.person?.id)).toEqual(['ada', 'ada']);
});

it('knows an open run from the live list even when its start is on an older page', () => {
  const { runs } = teamRuns(history([], active({ runs: [{ runId: 'long', cardId: 'paths', cardTitle: 'Paths', actorId: 'bo',
    actorName: 'Bo', state: 'running', updatedAt: at(-4), stopRequestedAt: null }] })), board);
  expect(runs).toEqual([{ runId: 'long', cardId: 'paths', person: { id: 'bo', name: 'Bo' }, startedAt: null, endedAt: null,
    result: 'open', durationMs: null, at: origin - 4_000 }]);
});

it('takes the live list as proof of a start that the loaded reports do not show', () => {
  const open = active({ runs: [{ runId: 'long', cardId: 'beds', cardTitle: 'Beds', actorId: 'ada', actorName: 'Ada',
    state: 'running', updatedAt: at(-4), stopRequestedAt: at(-20) }] });
  const { runs, unstarted } = teamRuns(history([event(9, 'long', 'stop_requested', -20, bo)], open), board);
  expect(runs).toMatchObject([{ runId: 'long', result: 'open', startedAt: null, person: { id: 'ada' } }]);
  expect(unstarted).toEqual([]);
});

it('adds up each person on its own and says how many runs have a time', () => {
  const { runs } = teamRuns(history([
    event(1, 'a1', 'running', -900), event(2, 'a1', 'succeeded', -600),
    event(3, 'b1', 'running', -800, bo), event(4, 'b1', 'failed', -700, bo),
    event(5, 'a2', 'succeeded', -500),
    event(6, 'a3', 'running', -400), event(7, 'a3', 'owner_resolved', -300, bo),
    // A renamed member keeps one row, with the latest name.
    event(8, 'b2', 'running', -200, { ...bo, actorName: 'Bodo' }),
  ]), board);
  expect(runsByPerson(runs, 'de')).toEqual([
    { person: { id: 'ada', name: 'Ada' }, runs: 3, succeeded: 2, failed: 0, open: 0, resolved: 1, measured: 1, durationMs: 300_000 },
    { person: { id: 'bo', name: 'Bodo' }, runs: 2, succeeded: 0, failed: 1, open: 1, resolved: 0, measured: 1, durationMs: 100_000 },
  ]);
});

it('filters every report of a run by the person who ran it', () => {
  const page = history([
    event(1, 'one', 'running', -90), event(2, 'one', 'stop_requested', -80, bo), event(3, 'two', 'running', -70, bo),
  ]);
  const workers = runWorkers(page);
  const entry = (id: string, extra: Partial<ProjectEvent>) => ({ id, at: origin, tone: 'report', title: '', source: '', cardIds: [], ...extra }) as ProjectEvent;
  const git = { ...entry('git', { commit: 'a' }), sources: [{ cardId: 'beds', runId: 'one' }, { cardId: 'paths', runId: 'unknown', actorId: 'cy' }] } as TeamGitEvent;
  const entries = [entry('start', { runId: 'one', actor: { id: 'ada', name: 'Ada' } }),
    entry('stop', { runId: 'one', actor: { id: 'bo', name: 'Bo' } }), entry('two', { runId: 'two' }), git, entry('none', {})];
  const ids = (person: string) => withWorker(entries, workers, person).map(item => item.id);
  expect(ids('')).toEqual(['start', 'stop', 'two', 'git', 'none']);
  expect(ids('ada')).toEqual(['start', 'stop', 'git']);
  expect(ids('bo')).toEqual(['two']);
  expect(ids('cy')).toEqual(['git']);
});

it('keeps loaded older reports while the latest page moves on, and drops them when reports in between are missing', () => {
  const rows = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => event(from + i, 'run', 'running', from + i - 500));
  const kept = { events: rows(1, 200), hasMore: false };
  const latest = { events: rows(121, 220), hasMore: true };
  expect(mergeRunEvents(null, latest)).toBe(latest);
  const merged = mergeRunEvents(kept, latest);
  expect(merged.events.map(item => item.sequence)).toEqual(Array.from({ length: 220 }, (_, i) => i + 1));
  expect(merged.hasMore).toBe(false);
  // The server is the source for its own range. A report it no longer sends does not come back from memory.
  const withdrawn = { events: latest.events.filter(item => item.sequence !== 150), hasMore: true };
  expect(mergeRunEvents(kept, withdrawn).events.some(item => item.sequence === 150)).toBe(false);
  const later = { events: rows(301, 400), hasMore: true };
  expect(mergeRunEvents(kept, later)).toBe(later);
  // Fewer than a page: the server has nothing older, so nothing can be missing in between.
  expect(mergeRunEvents(kept, { events: [], hasMore: false }).events).toEqual([]);
});

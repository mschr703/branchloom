import type { TeamMemberRunEvent } from '../main/team-workspace';
import type { ProjectEvent, ProjectHistory, TeamGitEvent } from './team-project-activity';

export interface RunPerson { id: string; name: string }
export interface TeamRun {
  runId: string;
  cardId: string;
  person: RunPerson;
  startedAt: number | null;
  endedAt: number | null;
  result: 'open' | 'succeeded' | 'failed' | 'resolved';
  /** From the reported start to the reported end. Null when one of them is missing. */
  durationMs: number | null;
  /** The reported start, otherwise the latest known report. */
  at: number;
}
export interface PersonRuns {
  person: RunPerson;
  runs: number; succeeded: number; failed: number; open: number; resolved: number;
  /** Runs with a known duration. The sum covers only these. */
  measured: number; durationMs: number;
}
type EventPage = Pick<ProjectHistory, 'events' | 'hasMore'>;
type Board = { cards: ReadonlyArray<{ id: string }>; observedAt: string };

/** A stop request or a resolution names the person taking that action, not the one whose agent worked. */
const fromWorker = (event: TeamMemberRunEvent) => event.kind !== 'stop_requested' && event.kind !== 'owner_resolved';

/** The latest reported name of every worker, by run. */
export function runWorkers({ events, active }: Pick<ProjectHistory, 'events' | 'active'>): Map<string, RunPerson> {
  const names = new Map<string, string>();
  const workers = new Map<string, string>();
  for (const { runId, actorId, actorName } of [...events.filter(fromWorker), ...(active.checkpoints ?? []), ...active.runs]) {
    names.set(actorId, actorName);
    if (!workers.has(runId)) workers.set(runId, actorId);
  }
  return new Map([...workers].map(([runId, id]) => [runId, { id, name: names.get(id)! }]));
}

/** Runs of visible cards, newest first. A reservation that ended without a reported start is not a run.
 * A run stays out when the loaded reports only name someone who stopped or resolved it. */
export function teamRuns(history: ProjectHistory, board: Board): { runs: TeamRun[]; unstarted: TeamRun[] } {
  const visible = new Set(board.cards.map(card => card.id));
  const observed = Math.max(Date.parse(board.observedAt), Date.parse(history.active.observedAt));
  const workers = runWorkers(history);
  const reports = new Map<string, TeamMemberRunEvent[]>();
  for (const event of history.events) {
    if (visible.has(event.cardId) && Date.parse(event.occurredAt) <= observed)
      reports.set(event.runId, [...(reports.get(event.runId) ?? []), event]);
  }
  const live = new Map(history.active.runs.filter(run => run.state === 'running' && visible.has(run.cardId) &&
    Date.parse(run.updatedAt) <= observed).map(run => [run.runId, run]));
  const runs: TeamRun[] = [], unstarted: TeamRun[] = [];
  for (const [runId, events] of reports) {
    const person = workers.get(runId);
    if (!person) continue;
    const time = (kind: TeamMemberRunEvent['kind']) => {
      const event = events.find(item => item.kind === kind);
      return event ? Date.parse(event.occurredAt) : null;
    };
    const startedAt = time('running');
    const succeeded = time('succeeded'), failed = time('failed');
    const endedAt = succeeded ?? failed;
    const resolved = time('owner_resolved');
    const run: TeamRun = {
      runId, cardId: events[0]!.cardId, person, startedAt, endedAt,
      result: succeeded !== null ? 'succeeded' : failed !== null ? 'failed' : resolved !== null ? 'resolved' : 'open',
      durationMs: startedAt !== null && endedAt !== null && endedAt >= startedAt ? endedAt - startedAt : null,
      at: startedAt ?? Date.parse(events.at(-1)!.occurredAt),
    };
    if (startedAt !== null || endedAt !== null || live.has(runId)) runs.push(run);
    else if (resolved !== null || time('cancelled') !== null || time('expired') !== null) unstarted.push(run);
  }
  // Its start can be older than every loaded report.
  for (const { runId, cardId, actorId, actorName, updatedAt } of live.values()) {
    if (!reports.has(runId)) runs.push({ runId, cardId, person: { id: actorId, name: actorName },
      startedAt: null, endedAt: null, result: 'open', durationMs: null, at: Date.parse(updatedAt) });
  }
  const newest = (a: TeamRun, b: TeamRun) => b.at - a.at || b.runId.localeCompare(a.runId);
  return { runs: runs.sort(newest), unstarted: unstarted.sort(newest) };
}

export function runsByPerson(runs: readonly TeamRun[], locale: string): PersonRuns[] {
  const people = new Map<string, PersonRuns>();
  for (const run of runs) {
    const row = people.get(run.person.id) ?? { person: run.person, runs: 0, succeeded: 0, failed: 0, open: 0, resolved: 0, measured: 0, durationMs: 0 };
    row.runs++;
    row[run.result]++;
    if (run.durationMs !== null) { row.measured++; row.durationMs += run.durationMs; }
    people.set(run.person.id, row);
  }
  return [...people.values()].sort((a, b) =>
    b.runs - a.runs || a.person.name.localeCompare(b.person.name, locale) || a.person.id.localeCompare(b.person.id));
}

/** Everything that belongs to the runs of one person, also a stop by someone else and a shared check with their part. */
export function withWorker(entries: ProjectEvent[], workers: ReadonlyMap<string, RunPerson>, person: string): ProjectEvent[] {
  if (!person) return entries;
  return entries.filter(entry => entry.runId ? workers.get(entry.runId)?.id === person
    : (entry as Partial<TeamGitEvent>).sources?.some(source => (source.actorId ?? workers.get(source.runId)?.id) === person));
}

/** The latest page replaces its own range. Older reports only stay while nothing can be missing in between. */
export function mergeRunEvents<T extends EventPage>(kept: EventPage | null, latest: T): T {
  const first = latest.events[0]?.sequence;
  if (!kept?.events.length || !latest.hasMore || first === undefined || first > kept.events.at(-1)!.sequence) return latest;
  const older = kept.events.filter(event => event.sequence < first);
  return older.length ? { ...latest, events: [...older, ...latest.events], hasMore: kept.hasMore } : latest;
}

export interface RunCoverage {
  /** Current members with at least one of the runs, out of all current members. */
  included: number; total: number;
  /** Names of the other members, and of people with a run who are no longer in the project. */
  without: string[]; former: string[];
}
/** A team figure always says whose runs it holds. No reported run is not the same as no work. */
export function runCoverage(members: ReadonlyArray<{ id: string; displayName: string }>, ran: Iterable<RunPerson>, locale: string): RunCoverage {
  const people = new Map([...ran].map(person => [person.id, person.name]));
  const without = members.filter(member => !people.has(member.id)).map(member => member.displayName);
  const former = [...people].filter(([id]) => !members.some(member => member.id === id)).map(([, name]) => name);
  const byName = (a: string, b: string) => a.localeCompare(b, locale);
  return { included: members.length - without.length, total: members.length, without: without.sort(byName), former: former.sort(byName) };
}

export type TeamRunSortKey = 'start' | 'card' | 'person' | 'result' | 'duration';
export interface TeamRunSort { key: TeamRunSortKey; down: boolean }
const resultOrder = ['succeeded', 'failed', 'resolved', 'open'] as const;

/** Runs without the value stay at the end in both directions. Equal values keep the newest run first. */
export function sortTeamRuns(runs: readonly TeamRun[], { key, down }: TeamRunSort, titles: ReadonlyMap<string, string>, locale: string): TeamRun[] {
  const value = (run: TeamRun): string | number | null => {
    if (key === 'start') return run.startedAt;
    if (key === 'card') return titles.get(run.cardId) ?? null;
    if (key === 'person') return run.person.name;
    if (key === 'result') return resultOrder.indexOf(run.result);
    return run.durationMs;
  };
  return runs.map(run => ({ run, value: value(run) })).sort((a, b) => {
    if (a.value === null || b.value === null) return Number(a.value === null) - Number(b.value === null) || b.run.at - a.run.at;
    const order = typeof a.value === 'string' ? a.value.localeCompare(String(b.value), locale) : a.value - Number(b.value);
    return (down ? -order : order) || b.run.at - a.run.at;
  }).map(item => item.run);
}

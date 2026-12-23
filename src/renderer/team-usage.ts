import type { TeamMemberRunEvent } from '../main/team-workspace';
import { memberRunFreshness } from '../shared/member-run-freshness';
import type { ProjectHistory } from './team-project-activity';
import { mergeRunEvents, teamRuns } from './team-run-usage';
import type { UsageRun } from './usage-data';

/** Runs that members reported to the team, for the same figures as local ones. The person takes the place of the agent.
 * Tokens, steps, lines and the agent stay on the device of that person and are missing here. */
export function teamUsageRuns(history: ProjectHistory, cards: ReadonlyArray<{ id: string; title: string }>): UsageRun[] {
  const { active, events, hasMore } = history;
  const titles = new Map(cards.map(card => [card.id, card.title]));
  const assigned = new Set(events.filter(event => event.kind === 'reserved' || event.kind === 'dispatching').map(event => event.runId));
  const working = new Set(active.runs.filter(run => run.state === 'running' &&
    memberRunFreshness(run.state, run.updatedAt, active.observedAt) === 'fresh').map(run => run.runId));
  return teamRuns(history, { cards, observedAt: active.observedAt }).runs
    // Older reports hold the start of such a run. It counts there, like every run on the day it started.
    .filter(run => run.startedAt !== null || !hasMore || assigned.has(run.runId))
    .map(run => ({
      id: run.runId, cardId: run.cardId, cardTitle: titles.get(run.cardId)!, agentId: run.person.id,
      state: run.result === 'failed' ? 'failed' : run.result === 'open' && working.has(run.runId) ? 'running' : 'exited',
      exitCode: run.result === 'succeeded' ? 0 : null,
      startedAt: new Date(run.at).toISOString(), endedAt: run.endedAt === null ? null : new Date(run.endedAt).toISOString(),
      origin: 'unknown', workflowId: null, workflowName: null, ...(run.startedAt === null ? { startMissing: true } : {}),
    }));
}

type EventPage = { events: TeamMemberRunEvent[]; hasMore: boolean };
/** Complete once the reports reach back to the start of the period. */
export type RunHistory = EventPage & { complete: boolean };

/** Reads the latest page and only as many older ones as the period needs. Pages that are already loaded are kept. */
export async function loadRunHistory(kept: EventPage | null, since: number, read: (beforeSequence?: number) => Promise<EventPage>,
  olderPages: number): Promise<RunHistory> {
  let loaded: EventPage = mergeRunEvents(kept, await read());
  const covered = () => !loaded.hasMore || loaded.events.length > 0 && Date.parse(loaded.events[0]!.occurredAt) < since;
  for (let count = 0; count < olderPages && loaded.events.length && !covered(); count++) {
    const older = await read(loaded.events[0]!.sequence);
    loaded = { events: [...older.events, ...loaded.events], hasMore: older.hasMore };
    if (!older.events.length) break;
  }
  return { ...loaded, complete: covered() };
}

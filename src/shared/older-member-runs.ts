import type { CollaborativeTeamBoard, EndedMemberRun } from '../main/team-remote-client';
import type { TeamMemberRunEvent } from '../main/team-workspace';

type EndedCard = Pick<CollaborativeTeamBoard['cards'][number], 'id' | 'lastMemberRun'>;
type Board = Pick<CollaborativeTeamBoard, 'recentMemberRuns'> & { cards?: readonly EndedCard[] };
/** An older team server sends no more than this many ended runs along with a board. */
export const BOARD_RUNS = 5;

/** A board together with what only the events still know: runs that ended before the last five, and who was asked to stop.
 * Otherwise a finished card looks untouched after five other runs, and a stopped run looks like a failure. */
export async function withOlderRuns<Shown extends Board>(board: Shown, events: () => Promise<{ events: readonly TeamMemberRunEvent[] }>): Promise<Shown> {
  const recent = board.recentMemberRuns ?? [];
  // A newer team server says all of it at every card.
  if (board.cards?.some(card => card.lastMemberRun) || recent.length < BOARD_RUNS && !recent.some(run => run.state === 'failed' && !run.stopRequestedAt)) return board;
  let older: Awaited<ReturnType<typeof events>>;
  // Then the board alone has to do.
  try { older = await events(); } catch { return board; }
  const known = new Set(recent.map(run => run.runId));
  const stops = new Map(older.events.flatMap(({ kind, runId, occurredAt }) => kind === 'stop_requested' ? [[runId, occurredAt] as const] : []));
  const ended = older.events.flatMap(({ kind, runId, cardId, actorId, actorName, occurredAt }): Board['recentMemberRuns'] =>
    (kind === 'succeeded' || kind === 'failed') && !known.has(runId) ? [{ runId, cardId, actorId, actorName, state: kind, updatedAt: occurredAt, exitCode: null }] : []);
  return { ...board, recentMemberRuns: [...recent, ...ended].map(run => stops.has(run.runId) && !run.stopRequestedAt ? { ...run, stopRequestedAt: stops.get(run.runId)! } : run) };
}

/** How the last run of a card ended, as far as this board says it. */
export function lastEndedRun(board: Pick<CollaborativeTeamBoard, 'recentMemberRuns'>, card: EndedCard): (EndedMemberRun & { stopped: boolean }) | undefined {
  const [last] = [...(card.lastMemberRun ? [card.lastMemberRun] : []), ...(board.recentMemberRuns ?? []).filter(run => run.cardId === card.id)]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return last && { ...last, stopped: last.state === 'failed' && !!last.stopRequestedAt };
}
